const $ = selector => document.querySelector(selector);
const channel = "https://www.youtube.com/@DrFunkBeat";
function watch(item) {
  if (!item.id && item.postId) return "https://www.youtube.com/post/" + item.postId;
  if (item.type === "ショート") return item.id ? "https://www.youtube.com/shorts/" + item.id : channel + "/shorts";
  if (item.id) return "https://www.youtube.com/watch?v=" + item.id;
  return item.url || channel + (item.type === "動画公開" ? "/videos" : "/streams");
}
const icon = name => '<svg aria-hidden="true" class="' + (name === "yt" ? "" : "icon") + '"><use href="#' + name + '"/></svg>';
function escapeText(text) {
  const span = document.createElement("span");
  span.textContent = text;
  return span.innerHTML;
}

const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tokyo", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const parts = time => Object.fromEntries(formatter.formatToParts(new Date(time)).map(p => [p.type, p.value]));
function dateLine(item) {
  const { month, day, weekday, year, hour, minute } = parts(item.at);
  return `<time datetime="${item.at}" aria-label="${year}年${month}月${day}日 日本時間${hour}時${minute}分">
    <span>${month}<em>.</em>${day}</span><b>${weekday.toUpperCase()}</b><strong>${hour}:${minute}</strong><small>JST</small>
  </time>`;
}
function displayTitle(title) {
  return title.replace(/\s*\/\s*【?(V版|Vtuber|nyanyannya).*$/i, "").replace(/\s*#Shorts.*/i, "") || title;
}
function actions(item, main = false) {
  const list = { "ショート":"ショート一覧", "動画公開":"動画一覧" }[item?.type] || "YouTube 配信一覧";
  const reminder = item?.id && !item.url && item.type !== "ショート";
  const link = !item ? "コミュニティで最新情報を見る" : !item.id && item.postId ? "告知を見る" : item.url ? "詳細を見る" :
    reminder ? (main ? "YouTubeの待機枠で通知を設定" : "待機枠で通知設定") : item.id ? "ショートを見る" : list;
  const href = item ? watch(item) : channel + "/posts";
  return `<div class="actions"><a class="primary" href="${href}">${item?.url ? "" : icon(reminder ? "bell" : "yt")}${link} ${icon("arrow")}</a></div>`;
}

function readPlans() {
  return Array.isArray(window.events) ? window.events.filter(p => p && typeof p.title === "string" &&
    p.title.trim() && typeof p.type === "string" && typeof p.at === "string" && Number.isFinite(Date.parse(p.at)) &&
    (!p.id || /^[\w-]{11}$/.test(p.id)) && (!p.url || /^https:\/\/[^"<>\s]+$/.test(p.url))) : [];
}
let shownAt = 0;
function showSchedule() {
  try {
    renderSchedule();
  } catch (error) {
    console.error("予定を表示できません", error);
    $("#next").innerHTML = actions(null, true);
    $("#today").textContent = $("#later").textContent = "";
  }
}
function renderSchedule() {
  const now = Date.now();
  const plans = readPlans();
  const midnight = t => Math.floor((t + 9 * 3600000) / 86400000);
  if (midnight(shownAt) === midnight(now) && ![...plans, ...feed.upcoming, ...(feed.notices || [])].some(item =>
    Date.parse(item.at) > shownAt && Date.parse(item.at) <= now)) return;
  shownAt = now;
  const { next:first, later:rest, today } = lineup(plans, feed, now);
  $("#today").innerHTML = today.map(item =>
    `<a class="wrap today" href="${watch(item)}"><strong>本日の配信${item.at ? "　" + parts(item.at).hour + ":" + parts(item.at).minute : ""}</strong><span>${escapeText(displayTitle(item.title))}</span>${icon("arrow")}</a>`).join("");
  const head = `<div class="kicker">${icon("wave")}${first ? "NEXT LIVE" : "SCHEDULE"}<span>${first ? "次回配信" : "通常の配信"}</span></div>`;
  $("#next").innerHTML = head + (first ? `${dateLine(first)}
    <div class="subject"><span class="tag">${escapeText(first.type)}</span><h2>${escapeText(displayTitle(first.title))}</h2></div>
    ${first.subtitle ? "<p>" + escapeText(first.subtitle) + "</p>" : ""}
    ${actions(first, true)}` :
    `<div class="regular"><span>土曜</span><strong>20:00</strong><small>JST</small></div>
     <div class="subject"><h2>次回の配信日は未定です</h2></div>
     ${actions(null, true)}`) +
    `<div class="links"><a class="save" href="${channel}">${icon("bell")}チャンネル登録後、ベルで通知を設定 ${icon("arrow")}</a>
    ${first ? `<a class="community" href="${channel}/posts">最新情報はYouTubeコミュニティへ ${icon("arrow")}</a>` : ""}</div>`;
  $("#later").innerHTML = rest.map(item => `<article>${dateLine(item)}
      <div class="subject"><span class="tag">${escapeText(item.type)}</span><h3>${escapeText(displayTitle(item.title))}</h3></div>
      ${actions(item)}</article>`).join("");
}
let lastFetch = Date.now();
function refresh() {
  if (document.hidden) return;
  showSchedule();
  if (location.protocol === "file:" || Date.now() - lastFetch < 30 * 60000) return;
  lastFetch = Date.now();
  for (const file of ["events.js", "feed.js"]) {
    const script = document.createElement("script");
    script.src = file + "?t=" + Math.floor(lastFetch / 1800000);
    script.onload = () => {
      script.remove();
      shownAt = 0;
      showSchedule();
      if (file === "feed.js") {
        showHighlights();
        select($('.filters [aria-pressed="true"]').dataset.group);
      }
    };
    script.onerror = () => script.remove();
    document.head.append(script);
  }
}
showSchedule();
const tick = () => {
  refresh();
  setTimeout(tick, 60000 - Date.now() % 60000);
};
setTimeout(tick, 60000 - Date.now() % 60000);
document.addEventListener("visibilitychange", refresh);
window.addEventListener("pageshow", refresh);

function tile({id, title, date}, shorts = false) {
  const name = displayTitle(title);
  return `<a class="tile" href="${shorts ? "https://www.youtube.com/shorts/" + id : watch({id})}">
    <div class="thumb"><img loading="lazy" alt="" src="https://i.ytimg.com/vi/${id}/hqdefault.jpg"><i></i></div>
    ${date ? "<small>" + date + "</small>" : ""}<h3>${escapeText(name)}</h3></a>`;
}
const reel = $(".reel");
const picks = Array.isArray(window.highlights) ? window.highlights.filter(row =>
  Array.isArray(row) && /^[\w-]{11}$/.test(row[0]) && /^\d{4}\.\d{2}\.\d{2}$/.test(row[1]) &&
  typeof row[2] === "string") : [];
function showHighlights() {
  const selected = new Set(picks.map(row => row[0]));
  const auto = (feed.picks || []).filter(v => !selected.has(v.id));
  const html = auto.map(v => tile(v)).join("") + picks.map(([id,date,title]) => tile({id,date,title})).join("");
  $("#highlights").hidden = !html;
  if (html !== reel.innerHTML) {
    reel.innerHTML = html;
    arrows();
  }
}
showHighlights();
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
for (const button of document.querySelectorAll(".browse button")) {
  button.onclick = () => {
    if (reel.children.length < 2) return;
    const step = reel.children[1].offsetLeft - reel.children[0].offsetLeft;
    reel.scrollBy({ left: step * Number(button.dataset.dir), behavior: reduced.matches ? "instant" : "smooth" });
  };
}
function arrows() {
  $(".browse button:first-child").disabled = reel.scrollLeft < 2;
  $(".browse button:last-child").disabled = reel.scrollLeft + reel.clientWidth >= reel.scrollWidth - 2;
}
reel.addEventListener("scroll", arrows);
new ResizeObserver(arrows).observe(reel);
const filters = document.querySelectorAll(".filters button");
function select(group) {
  filters.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.group === group)));
  $("#grid").classList.toggle("shorts", group === "shorts");
  $("#grid").innerHTML = feed[group].map(item => tile(item, group === "shorts")).join("");
  if (!feed[group].length) $("#grid").textContent = "公開中の動画はありません";
  $(".more").href = channel + "/" + group;
}
filters.forEach(button => button.onclick = () => select(button.dataset.group));
select("videos");
