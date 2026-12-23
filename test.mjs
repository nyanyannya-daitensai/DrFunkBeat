import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import schedule from "./docs/schedule.js";
import { collect, notices } from "./sync.mjs";

const plans = vm.runInNewContext(readFileSync("docs/events.js", "utf8") + "\nevents");
const manual = { title: "Game", at: "2026-12-24T20:00+09:00", type: "配信" };
const slot = { id: "slot1234567", at: "2026-12-24T11:00Z", title: "【Game】配信" };
const feed = { upcoming: [slot], streams: [], videos: [], shorts: [] };

const post = (text, age = "1 時間前") => ({
  postId:"Ug_123456789", contentText:{runs:[{text}]}, publishedTimeText:{runs:[{text:age}]}
});
const now = Date.parse("2026-12-23T17:00+09:00");
test("告知の日本時間、年越し、全角数字を読み、限定・未定・古い相対日付を出さない", () => {
  const list = notices([post("明日夜８時から配信\n1月4日 ２２時３０分 ショート公開\n12/30 動画公開 12:00")], now);
  assert.deepEqual(list.map(v=>v.at), [manual.at,"2027-01-04T22:30+09:00","2026-12-30T12:00+09:00"]);
  assert.equal(list[1].type,"ショート");
  assert.equal(list[2].type,"動画公開");
  for (const text of ["明日メン限配信２０時","12月24日 20:00 メンバー限定配信","次回はクリスマス配信の予定",
    "明日メンバーシップ限定配信 20時","明日20時前後に配信","明日20時くらいに配信","明日深夜1時に配信",
    "12/24 25:00 配信","12/24 20:00か21:00に配信","2/30 20:00 配信","12/24 20:00 配信するかも"]) {
    assert.deepEqual(notices([post(text)],now),[],text);
  }
  assert.deepEqual(notices([post("本日20時に配信","3 日前")],now),[]);
  for (const text of ["明日20時の配信は休み","明日20時の配信はありません","明日20:00から配信しない"]) {
    assert.equal(notices([post(text)],now)[0].cancelled,true,text);
  }
});
test("朝のアーカイブと夜の予定、同じ日の2枠、別日のメン限を区別する", () => {
  const liveDay = Math.floor((now+32400000)/86400000);
  const streams = [{...slot,liveDay,at:"2026-12-23T08:00+09:00"}];
  const noticesToday = notices([post("本日20時に配信\n明日20時はメン限配信")],now);
  assert.equal(noticesToday.length,1);
  const result = schedule.lineup([],{...feed,upcoming:[],streams,notices:noticesToday},now);
  assert.equal(result.next.at,"2026-12-23T20:00+09:00");
  assert.equal(result.today.length,1);
  const two = notices([post("明日20時から配信\n明日22時から配信")],now);
  assert.equal(schedule([],{...feed,notices:two},now).length,2);
});
test("告知だけの予定、待機枠への切替、休止、再告知を区別する", () => {
  const plan = post("12月24日(木) 20時から配信");
  const stop = post("12/24の配信はお休み");
  const pending = {...feed,upcoming:[],notices:notices([plan],now)};
  assert.equal(schedule.lineup([],pending,now).next.postId,plan.postId);
  const moved = {...slot, at:"2026-12-24T12:00Z"};
  const published = {...pending,upcoming:[moved]};
  assert.deepEqual(schedule.lineup([],published,now).next,moved);
  assert.deepEqual(schedule.lineup([],published,Date.parse(manual.at)).today,[]);
  assert.equal(schedule([manual],published,now).length,1);
  const paused = {...published,notices:notices([stop,plan],now)};
  assert.equal(schedule.lineup([manual],paused,now).next,undefined);
  assert.equal(schedule.lineup([manual],{...published,notices:notices([plan,stop],now)},now).next.id,slot.id);
  const at = Date.parse(manual.at);
  assert.equal(schedule.lineup([],pending,at).today.length,1);
  assert.equal(schedule.lineup([],pending,at+14400000).today.length,0);
});

test("記念回を優先し動画は再生数で選ぶ。公開前・限定・ショートは候補に混ぜない", async () => {
  const entry = (id,title,view_count) => ({id:id.padEnd(11,"_"),title,view_count});
  const lists = ["streams","videos","shorts"].map(tab=>({
    channel_id:"UCsBXkHFGrYq3URpiWc8tkHQ",webpage_url:"https://www.youtube.com/@DrFunkBeat/"+tab,
    entries:[entry(tab,tab,42)]
  }));
  lists[0].entries.push(entry("birthday","生誕祭",7),entry("member","メン限の周年配信",500));
  lists[1].entries.push(entry("popular","人気動画",55),{...entry("next","新作",200),live_status:"is_upcoming"});
  for (const [i,list] of lists.entries()) list.entries.push({...entry("member"+i,"【メンバーシップ限定】雑談",1000),live_status:"is_upcoming"});
  const result = await collect(lists,async()=>slot.at);
  assert.equal(result.upcoming.length,1);
  assert.deepEqual(result.picks.map(v=>v.title),["生誕祭","人気動画"]);
});

test("公開用の項目と日時を検査", () => {
  for (const item of plans) {
    assert.ok(item.title && item.type && Number.isFinite(Date.parse(item.at)) && item.at.endsWith("+09:00"));
    if (item.id) assert.match(item.id, /^[\w-]{11}$/);
    if (item.url) assert.match(item.url, /^https:\/\/[^"<>\s]+$/);
    for (const key of Object.keys(item)) assert.ok(["title","subtitle","type","id","at","url"].includes(key));
  }
});
test("ハイライトのID・配信日・見出しを検査", () => {
  const highlights = vm.runInNewContext(readFileSync("docs/highlights.js","utf8") + "\nhighlights");
  assert.ok(highlights.length);
  for (const [id,date,title] of highlights) {
    assert.match(id,/^[\w-]{11}$/);
    assert.match(date,/^\d{4}\.\d{2}\.\d{2}$/);
    assert.ok(title.trim());
  }
});
test("同時刻の重複、ID、時刻変更、開始境界", () => {
  const linked = { ...manual, id:slot.id };
  for (const list of [[manual,manual],[manual,linked],[linked,manual],[linked,linked]]) {
    for (const offset of [-1,0,1]) {
      const result = schedule(list, feed, Date.parse(slot.at) + offset);
      assert.deepEqual(result.map(v => v.id), offset < 0 ? [slot.id] : []);
    }
  }
  const moved = { ...slot, at:"2026-12-24T12:15Z" };
  assert.deepEqual(schedule([manual], { ...feed, upcoming:[moved] }, 0).map(v => v.at), [moved.at]);
  assert.equal(schedule([linked], { ...feed, upcoming:[], streams:[slot] }, 0).length, 0);
});
test("次回配信は動画より優先し、開始済みは日本時間の当日だけ残す", () => {
  const later = { ...manual, title:"Next", at:"2026-12-31T20:00+09:00" };
  const video = { title:"Video", at:"2026-12-24T19:00+09:00", type:"動画公開" };
  const plans = [later, manual, video];
  const at = Date.parse(slot.at);
  const before = schedule.lineup(plans, feed, at - 7200000);
  assert.equal(before.next.id, slot.id);
  assert.deepEqual(before.later, [video, later]);
  const started = schedule.lineup(plans, feed, at);
  assert.equal(started.next.title, "Next");
  assert.deepEqual(started.today.map(v => v.title), ["Game"]);
  const stale = { ...feed, streams:[{...slot, liveDay: Math.floor((at + 32400000) / 86400000)}] };
  const midnight = Date.parse("2026-12-25T00:00+09:00");
  assert.deepEqual(schedule.lineup(plans, stale, midnight - 1).today.map(v => v.id), [slot.id]);
  assert.equal(schedule.lineup(plans, stale, midnight).today.length, 0);
  assert.equal(schedule.lineup(plans, stale, Date.parse(later.at)).next, undefined);
  assert.equal(schedule.lineup([video], { ...feed, upcoming:[] }, at - 7200000).next, undefined);
});

test("改題した公開枠は開始の前後で1件。動画・ショート・外部イベントは当日の配信帯に出さない", () => {
  const at = Date.parse(slot.at);
  const changed = {...slot, title:"新しい配信名"};
  const liveDay = Math.floor((at + 32400000) / 86400000);
  const other = [{...manual,type:"動画公開"},{...manual,type:"ショート"},{...manual,url:"https://example.org"}];
  const plans = [manual,...other];
  const before = schedule.lineup(plans, {...feed,upcoming:[changed]}, at-1);
  assert.equal(before.next.id, changed.id);
  assert.equal(before.next.title, changed.title);
  assert.deepEqual(before.later, other);
  for (const title of [changed.title,slot.title]) {
    for (const stamp of [slot.at,undefined]) {
      const active = {...feed,upcoming:[],streams:[{...changed,liveDay,title,at:stamp}]};
      const result = schedule.lineup(plans, active, at);
      assert.deepEqual(result.today.map(v=>v.id),[slot.id]);
      assert.equal(Date.parse(result.today[0].at),at);
      assert.equal(result.next,undefined);
      assert.equal(schedule.lineup(plans, active, at+14400000).today.length,0);
    }
  }
});

test("同時刻の別種・複数候補・別IDは時刻だけで統合しない", () => {
  const other = {...slot, id:"other123456", title:"ゲーム"};
  const renamed = {...slot,title:"別名"};
  for (const upcoming of [[other,renamed],[renamed,other]]) {
    assert.equal(schedule([manual], {...feed,upcoming}, 0).length,3);
    assert.equal(schedule([{...manual,id:slot.id}], {...feed,upcoming}, 0).length,2);
  }
  assert.equal(schedule([{...manual,id:other.id}],feed,0).length,2);
  assert.equal(schedule([manual],{...feed,upcoming:[{...slot,type:"動画公開"}]},0).length,2);
});

test("ID付き告知の改題と同名の別回を区別し、公開済みの種類を優先する", () => {
  const at = Date.parse(slot.at);
  const linked = {...manual,id:slot.id};
  const later = {...manual,at:"2026-12-24T21:00+09:00"};
  for (const plans of [[manual,linked,later],[later,linked,manual]]) {
    for (const title of [slot.title,"新題"]) {
      const result = schedule.lineup(plans,{...feed,upcoming:[{...slot,title}]},at);
      assert.deepEqual(result.today.map(v=>v.id),[slot.id]);
      assert.equal(result.next.at,later.at);
    }
  }
  for (const type of ["動画公開","ショート"]) {
    const result = schedule.lineup([linked],{...feed,upcoming:[{...slot,type}]},at);
    assert.deepEqual(result.today,[]);
  }
});

test("同日の同名配信はIDで区別し、終了後もその日は残す", () => {
  const earlier = { ...slot, id:"other123456", at:"2026-12-24T10:00Z" };
  const past = { ...feed, streams:[earlier], upcoming:[] };
  const result = schedule.lineup([earlier,slot], past, Date.parse(slot.at));
  assert.deepEqual(result.today.map(v => v.id).sort(),[earlier.id,slot.id]);
});
test("ショートが先でも配信が次回。配信未定ならショートは一覧だけに出す", () => {
  const clip = { type:"ショート", at:"2026-12-24T10:00Z", title:"新作ショート公開" };
  const published = { ...clip, id:"short123456", title:"Public" };
  const now = Date.parse(clip.at) - 1;
  const result = schedule.lineup([clip], { ...feed, upcoming:[published,slot] }, now);
  assert.equal(result.next.id, slot.id);
  assert.deepEqual(result.later,[published]);
  const noStream = schedule.lineup([clip], { ...feed, upcoming:[] }, now);
  assert.equal(noStream.next, undefined);
  assert.deepEqual(noStream.later,[clip]);
});

test("入力順に関係なく開始前だけを日時順に返す", () => {
  for (let n = 0; n < 80; n++) {
    const at = i => new Date(Date.UTC(2026,11,20,i)).toISOString();
    const list = Array.from({length:80}, (_,i) => ({title:"test",at:at(79-i)}));
    const result = schedule(list, { ...feed, upcoming:[] }, Date.parse(at(n)));
    assert.deepEqual(result.map(v => v.at),Array.from({length:79-n},(_,i)=>at(n+1+i)));
  }
});
test("常設チャット・限定を除外し、公開枠だけのタブも処理", async () => {
  const lists = ["streams","videos","shorts"].map(tab => ({
    channel_id:"UCsBXkHFGrYq3URpiWc8tkHQ", webpage_url:"https://www.youtube.com/@DrFunkBeat/" + tab,
    entries:[{id:tab.padEnd(11,"1"),title:"フリーチャットを作る配信"}]
  }));
  lists[0].entries = [
    {...slot,id:"b1pCUHgKqwA"}, {...slot,id:"member12345",availability:"subscriber_only"},
    {...slot,id:"member12346",title:"【メンバー限定】歌枠"}, {...slot,live_status:"is_upcoming"}
  ];
  lists[2].entries.push({ id:"short123456", title:"Short", live_status:"is_upcoming" });
  const result = await collect(lists, async () => slot.at);
  assert.deepEqual(result.streams, []);
  assert.deepEqual(result.upcoming.map(v => [v.id,v.type]), [[slot.id,"配信"],["short123456","ショート"]]);
  assert.equal(result.videos.length, 1);
  await assert.rejects(collect(lists, async () => { throw Error("time"); }), /time/);
  lists[0].entries = [{...slot,live_status:"is_live"}];
  const active = await collect(lists, async () => slot.at);
  assert.equal(active.streams[0].at,slot.at);
  assert.equal(active.streams[0].liveDay, Math.floor((Date.parse(slot.at)+32400000)/86400000));
  lists[0].entries[0].live_status = "was_live";
  const at = Date.parse(slot.at);
  for (const stamp of [slot.at,"2026-12-24"]) {
    const ended = await collect(lists, async (id,archive) => archive ? stamp : slot.at);
    assert.deepEqual(schedule.lineup([], ended, at+1).today.map(v=>v.id),[slot.id]);
    assert.equal(schedule.lineup([], ended, at+14400000).today.length,0);
    assert.equal(!!ended.streams[0].at,stamp===slot.at);
  }
});
