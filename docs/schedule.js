const time = event => Date.parse(event.at);
const jstDay = t => Math.floor((t + 9 * 3600000) / 86400000);
const day = event => event.liveDay ?? jstDay(time(event));
function kind(event) {
  if (event.url) return "外部";
  return ["ショート", "動画公開"].includes(event.type) ? event.type : "配信";
}
function sameTitle(plan, slot) {
  return slot.title.includes(plan.title) || (plan.subtitle && slot.title.includes(plan.subtitle));
}

function merge(plans, feed, now) {
  const known = new Set([...feed.streams, ...feed.videos, ...feed.shorts].map(v => v.id));
  const live = feed.streams.filter(v => v.liveDay === jstDay(now));
  const notices = feed.notices || [];
  const cancelled = v => notices.some(n => n.cancelled && n.type === kind(v) &&
    day(v) === jstDay(Date.parse(n.date)));
  const slots = [...live, ...feed.upcoming.filter(v => !known.has(v.id) && !cancelled(v))];
  plans = plans.filter(p => !cancelled(p));
  for (const notice of notices) {
    if (notice.cancelled) continue;
    const same = v => day(v) === day(notice) && kind(v) === kind(notice);
    // 公開枠があればリンクと時刻はそちらを優先する。
    const multiple = notices.filter(n => !n.cancelled && same(n)).length > 1;
    const relevant = v => same(v) && (time(v) === time(notice) ||
      (!multiple && (v.liveDay != null || time(v) <= now) === (time(notice) <= now)));
    if (slots.some(relevant) || (!multiple && slots.some(s => same(s) && s.liveDay == null && time(s) > now))) continue;
    const matches = plans.filter(relevant);
    if (!matches.length) plans.push(notice);
    else if (matches.length === 1 && !matches[0].id) {
      const plan = matches[0];
      plans[plans.indexOf(plan)] = { ...plan, at:notice.at, postId:notice.postId };
    }
  }
  const key = p => JSON.stringify([time(p),kind(p),p.title,p.url]);
  const linked = new Map(plans.filter(p => p.id).map(p => [p.id,p]));
  const assigned = new Set([...linked.values()].map(key));
  const unlinked = [...new Map(plans.filter(p => !p.id && !assigned.has(key(p))).map(p => [key(p),p])).values()];
  const merged = new Map();
  const manual = [];
  for (const plan of [...linked.values(), ...unlinked]) {
    const matches = slots.filter(s => !linked.has(s.id) && kind(s) === kind(plan) && day(s) === day(plan));
    const peers = unlinked.filter(p => kind(p) === kind(plan) && day(p) === day(plan));
    const exact = matches.filter(s => time(s) === time(plan));
    const named = matches.filter(s => sameTitle(plan, s));
    let slot;
    if (plan.id) slot = slots.find(s => s.id === plan.id);
    else if (kind(plan) !== "外部") {
      const both = exact.filter(s => sameTitle(plan, s));
      if (both.length === 1) slot = both[0];
      if (!slot && kind(plan) !== "ショート" && named.length === 1 &&
          peers.filter(p => sameTitle(p, named[0])).length === 1) slot = named[0];
      // 改題時は同じ種類・時刻の候補が双方で一つの場合に限る。
      if (!slot && exact.length === 1 && peers.filter(p => time(p) === time(plan)).length === 1) slot = exact[0];
      // 旧フィードには開始時刻がないため、当日の開始済み配信だけで照合する。
      if (!slot && kind(plan) === "配信" && time(plan) <= now && matches.length === 1 &&
          matches[0].liveDay != null && !matches[0].at && peers.filter(p => time(p) <= now).length === 1) slot = matches[0];
    }
    if (slot) {
      if (!merged.has(slot) && kind(plan) === kind(slot) && kind(slot) !== "ショート") {
        const title = sameTitle(plan, slot) ? plan.title : slot.title;
        merged.set(slot, { ...slot, ...plan, title, at: slot.at || plan.at, id: slot.id });
      }
    } else if (!known.has(plan.id) || (feed.streams.some(v => v.id === plan.id && v.liveDay == null) &&
        day(plan) === jstDay(now) && time(plan) <= now)) {
      manual.push({ ...plan });
    }
  }
  return slots.map(slot => merged.get(slot) || slot).concat(manual)
    .sort((a, b) => (time(a) || 0) - (time(b) || 0));
}

function schedule(plans, feed, now) {
  return merge(plans, feed, now).filter(v => v.liveDay == null && time(v) > now);
}
function lineup(plans, feed, now) {
  const later = [], today = [];
  let next;
  for (const item of merge(plans, feed, now)) {
    if (item.liveDay == null && time(item) > now) {
      if (!next && kind(item) === "配信") next = item;
      else later.push(item);
    } else if (kind(item) === "配信" && day(item) === jstDay(now)) {
      today.push(item);
    }
  }
  return { next, later, today };
}
if (typeof module !== "undefined") module.exports = Object.assign(schedule, { lineup });
