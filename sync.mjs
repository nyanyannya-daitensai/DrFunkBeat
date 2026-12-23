import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const channel = "UCsBXkHFGrYq3URpiWc8tkHQ";
const tabs = ["streams", "videos", "shorts"];

async function youtube(path) {
  const res = await fetch("https://www.youtube.com/" + path, {signal:AbortSignal.timeout(15000)});
  if (!res.ok) throw Error("YouTube HTTP " + res.status);
  return res.text();
}

const jst = t => new Date(t + 32400000).toISOString().slice(0,10);
const pad = n => String(n).padStart(2,"0");
const restricted = /メン限|メンバー(?:シップ)?(?:限定|向け|配信)|限定公開|会員限定|members[ -]only/i;

function postDate(text, now, age) {
  const dates = [...text.matchAll(/(?:(\d{4})[年/.-])?(\d{1,2})[月/.-](\d{1,2})日?|本日|今日|明日/g)];
  if (dates.length !== 1) return;
  const [label,year,month,date] = dates[0];
  if (!month) {
    const match = age.match(/^(\d+)\s*(秒|分|時間)前/);
    if (!match) return;
    const unit = {秒:1000,分:60000,時間:3600000}[match[2]];
    const latest = now - Number(match[1])*unit;
    if (jst(latest) !== jst(latest-unit)) return;
    return jst(latest + (label==="明日" ? 86400000 : 0));
  }
  const today = jst(now);
  const md = pad(month)+"-"+pad(date);
  const yyyy = year || Number(today.slice(0,4)) + Number(md < today.slice(5));
  const result = yyyy+"-"+md;
  const distance = Date.parse(result) - Date.parse(today);
  if (distance >= 0 && distance <= 90*86400000 && jst(Date.parse(result)) === result) return result;
}

// 新しい投稿を優先し、本文は保存しない。日時が曖昧なときはコミュニティへの案内に任せる。
export function notices(posts, now) {
  const entries = new Map();
  for (const {postId, contentText, publishedTimeText} of posts) {
    if (!/^[\w-]{10,80}$/.test(postId)) continue;
    const age = publishedTimeText?.runs?.[0]?.text ?? "";
    if (/か月前|ヶ月前|年前/.test(age)) continue;
    const body = contentText?.runs?.map(r => r.text).join("").normalize("NFKC") ?? "";
    const lines = body.split(/\n/);
    if (lines.some(line => restricted.test(line) && !/配信|ショート|動画/.test(line))) continue;
    const newer = new Set(entries.keys());
    for (const text of lines) {
      if (!/配信|ショート|動画公開|動画を公開/.test(text) ||
          restricted.test(text) || /未定|かも|検討|仮|ありがとう|終了|変更前|投票|[?？]|深夜|前後|くらい|ぐらい|予定なし/.test(text)) continue;
      const type = /ショート/.test(text) ? "ショート" : /動画公開|動画を公開/.test(text) ? "動画公開" : "配信";
      const date = postDate(text,now,age);
      if (!date || newer.has(date+type)) continue;
      const group = entries.get(date+type) || [];
      if (group[0]?.cancelled) continue;
      if (/休み|おやすみ|中止|延期|休止|配信(?:は|が)?(?:なし|ありません|ない|しない|しません)/.test(text)) {
        entries.set(date+type,[{date,type,cancelled:true,postId}]);
        continue;
      }
      const clocks = [...text.matchAll(/(\d{1,2})(?::(\d{2})|時(?:(\d{1,2})分|半)?)/g)];
      if (clocks.length !== 1 || /まで|以降|頃|ごろ|ありません/.test(text)) continue;
      const [raw,h,m,minutes] = clocks[0];
      const hour = Number(h) + (/午後|夜/.test(text) && Number(h)<12 ? 12 : 0);
      const minute = Number(m ?? minutes ?? (raw.endsWith("半") ? 30 : 0));
      if (hour>23 || minute>59) continue;
      const at = date+"T"+pad(hour)+":"+pad(minute)+"+09:00";
      const title = type==="配信" ? "YouTube配信" : type==="ショート" ? "新作ショート公開" : "動画公開";
      if (!group.some(n => n.at === at)) group.push({at,type,title,postId});
      entries.set(date+type,group);
    }
  }
  return [...entries.values()].flat();
}

async function community() {
  const html = await youtube("channel/"+channel+"/posts?hl=ja");
  const data = JSON.parse(html.split("var ytInitialData = ")[1].split(";</script>")[0]);
  if (data.metadata?.channelMetadataRenderer?.externalId !== channel) throw Error("Community channel mismatch");
  const posts = [];
  function walk(obj) {
    if (!obj || typeof obj !== "object") return;
    if (obj.postId && obj.contentText && obj.authorEndpoint?.browseEndpoint?.browseId === channel) posts.push(obj);
    else Object.values(obj).forEach(walk);
  }
  walk(data.contents);
  if (!posts.length) throw Error("No public posts found");
  return notices(posts, Date.now());
}

export async function startTime(id, archive = false) {
  const html = await youtube("watch?v=" + id + "&hl=ja");
  const stamp = html.match(/"scheduledStartTime":"(\d+)"/)?.[1];
  if (stamp) return new Date(Number(stamp) * 1000).toISOString();
  const iso = html.match(/"liveBroadcastDetails":\{[^}]*"startTimestamp":"([^"]+)"/)?.[1];
  if (iso) return new Date(iso).toISOString();
  if (archive) {
    const date = html.match(/"publishDate":\{"simpleText":"(\d{4}\/\d{2}\/\d{2})\s*にライブ配信/)?.[1];
    if (date) return date.replaceAll("/", "-");
  }
  throw Error("Missing scheduled time: " + id);
}

export async function collect(lists, getTime = startTime) {
  const feed = { upcoming: [], picks: [] };
  const seen = new Set();
  for (const [i, tab] of tabs.entries()) {
    const list = lists[i];
    if (list.channel_id !== channel || !list.webpage_url.endsWith("/" + tab)) throw Error("Channel or tab mismatch");
    feed[tab] = [];
    let checkArchive = tab === "streams";
    const candidates = [];
    for (const { id, title, live_status, availability, view_count } of list.entries) {
      if (!/^[\w-]{11}$/.test(id ?? "") || typeof title !== "string" || !title) throw Error("Unexpected video data");
      if (seen.has(id) || (availability && availability !== "public")) continue;
      if (id === "b1pCUHgKqwA" || restricted.test(title)) continue;
      seen.add(id);
      if (live_status === "is_upcoming") {
        const type = { streams: "配信", videos: "動画公開", shorts: "ショート" }[tab];
        feed.upcoming.push({ id, title, at: await getTime(id), type });
        continue;
      }
      if (live_status !== "is_live" && tab !== "shorts" && Number.isFinite(view_count) && view_count > 0) {
        candidates.push({id, title, views:view_count, special:/周年|生誕祭|大天祭|記念配信/.test(title.normalize("NFKC"))});
      }
      if (feed[tab].length < 6) {
        const video = { id, title };
        const live = live_status === "is_live";
        if (tab === "streams" && (live || (checkArchive && live_status === "was_live"))) {
          try {
            const start = await getTime(id, !live);
            if (start.includes("T")) video.at = start;
            video.liveDay = Math.floor((Date.parse(start) + 9 * 3600000) / 86400000);
            // 当日分だけ追い、前日以前のアーカイブに達したら打ち切る。
            if (!live && video.liveDay < Math.floor((Date.now() + 9 * 3600000) / 86400000)) checkArchive = false;
          } catch {
            // 開始時刻を取得できなくても一覧の更新は続ける。
            if (live) video.liveDay = Math.floor((Date.now() + 9 * 3600000) / 86400000);
            else checkArchive = false;
          }
        }
        feed[tab].push(video);
      }
    }
    // 各一覧から記念回、次に再生数を優先する。再生数だけの増減では再配信しない。
    const pick = candidates.sort((a,b) => Number(b.special)-Number(a.special) || b.views-a.views)[0];
    if (pick) feed.picks.push({id:pick.id,title:pick.title});
    if (!list.entries.length) throw Error("Empty source: " + tab);
  }
  return feed;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const dump = execFileSync("yt-dlp", ["--ignore-config", "--encoding", "utf-8", "--flat-playlist",
    "--socket-timeout", "15", "--retries", "2", "--playlist-end", "25", "-J", ...tabs.map(tab => "https://www.youtube.com/channel/" + channel + "/" + tab)
  ], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const data = await collect(dump.trim().split(/\r?\n/).map(line => JSON.parse(line)));
  try {
    data.notices = await community();
  } catch (error) {
    console.warn("Community:", error.message.slice(0,100));
  }
  data.verifiedMonth = jst(Date.now()).slice(0,7);
  await writeFile(new URL("./docs/feed.js", import.meta.url), "var feed = " + JSON.stringify(data, null, 2) + ";\n");
}
