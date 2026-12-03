// Is an app name free? Looks each name up in the App Store (Apple's search API, in a
// few countries) and in Google Play's search, and lists every listing whose title or
// package id contains the name. A plain web search misses store listings: two names
// that "returned nothing" on the web were live apps.
//   node check-names.mjs <name> [name ...]
const COUNTRIES = ['us', 'gb', 'in', 'de'];
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

async function appStore(name) {
  const hits = [];
  for (const c of COUNTRIES) {
    const url = `https://itunes.apple.com/search?entity=software&limit=25&country=${c}&term=${encodeURIComponent(name)}`;
    try {
      const res = await fetch(url);
      const data = await res.json();
      for (const app of data.results || []) {
        if (squash(app.trackName).includes(squash(name))) hits.push(`App Store (${c}): ${app.trackName} by ${app.sellerName}`);
      }
    } catch (e) {
      hits.push(`App Store (${c}): lookup failed, ${e.message}`);
    }
  }
  return hits;
}

async function googlePlay(name) {
  const hits = [];
  try {
    const res = await fetch(`https://play.google.com/store/search?c=apps&hl=en&gl=US&q=${encodeURIComponent(name)}`, { headers: { 'Accept-Language': 'en-US' } });
    const html = await res.text();
    for (const m of html.matchAll(/<span class="DdYX5">([^<]+)<\/span>/g)) {
      if (squash(m[1]).includes(squash(name))) hits.push(`Google Play: ${decode(m[1])}`);
    }
    for (const m of html.matchAll(/\/store\/apps\/details\?id=([A-Za-z0-9_.]+)/g)) {
      if (squash(m[1]).includes(squash(name))) hits.push(`Google Play id: ${m[1]}`);
    }
  } catch (e) {
    hits.push(`Google Play: lookup failed, ${e.message}`);
  }
  return hits;
}

const names = process.argv.slice(2).flatMap((a) => a.split(',')).filter(Boolean);
if (!names.length) {
  console.error('usage: node check-names.mjs <name> [name ...]');
  process.exit(1);
}
for (const name of names) {
  const hits = [...new Set([...(await appStore(name)), ...(await googlePlay(name))])];
  console.log(hits.length ? `${name}: TAKEN or check\n  ${hits.join('\n  ')}` : `${name}: no listing in either store`);
}
