import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const C = {
  bg: '#171224', stroke: '#493765', title: '#F5F3FF', text: '#D8CFE8',
  muted: '#B8ADCF', accent: '#C4B5FD',
  heat: ['#292039', '#4C3478', '#7450AE', '#A78BFA', '#E0C9FF'],
};
const palette = ['#A78BFA', '#D8B4FE', '#7DD3FC', '#6EE7B7', '#F9A8D4', '#78708B'];
const files = ['stats.svg', 'languages.svg', 'heatmap.svg', 'heatmap-3d.svg'];
const fmt = new Intl.NumberFormat('en-US');

export const escapeXML = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[char]);

const txt = (x, y, value, attrs = '') =>
  `<text x="${x}" y="${y}" ${attrs}>${escapeXML(value)}</text>`;
const panel = (w, h, title, body, description = title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="title desc">
  <title id="title">${escapeXML(title)}</title><desc id="desc">${escapeXML(description)}</desc>
  <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="14" fill="${C.bg}" stroke="${C.stroke}"/>
  <g font-family="system-ui, Segoe UI, sans-serif" fill="${C.text}">
    ${txt(22, 32, title, `font-size="17" font-weight="700" fill="${C.title}"`)}
    ${body}
  </g>
</svg>\n`;

export function aggregateLanguages(repos) {
  const counts = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages?.edges ?? []) {
      if (Number.isFinite(edge.size) && edge.size > 0 && edge.node?.name)
        counts.set(edge.node.name, (counts.get(edge.node.name) ?? 0) + edge.size);
    }
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = sorted.reduce((sum, [, size]) => sum + size, 0);
  if (!total) return [];
  const top = sorted.slice(0, 5);
  if (sorted.length > 5) top.push(['Other', sorted.slice(5).reduce((sum, [, size]) => sum + size, 0)]);
  return top.map(([name, size], index) => ({ name, share: size / total, color: palette[index] }));
}

const query = `query Profile($login: String!, $cursor: String) {
  user(login: $login) {
    repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      nodes {
        stargazerCount
        languages(first: 100, orderBy: {field: SIZE, direction: DESC}) {
          edges { size node { name } }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date weekday contributionCount } }
      }
    }
  }
}`;

export async function fetchProfile(login, token, fetchImpl = fetch) {
  if (!login || !token) throw new Error('GITHUB_ACTOR_LOGIN and GITHUB_TOKEN are required');
  const repos = [];
  let cursor = null;
  let contributions;
  do {
    const response = await fetchImpl('https://api.github.com/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-activity-updater' },
      body: JSON.stringify({ query, variables: { login, cursor } }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub API returned HTTP ${response.status}`);
    const data = await response.json();
    if (data.errors?.length || !data.data?.user) throw new Error('GitHub GraphQL returned an error: ' + JSON.stringify(data.errors ?? []));
    const user = data.data.user;
    contributions ??= user.contributionsCollection;
    repos.push(...user.repositories.nodes.filter(Boolean));
    cursor = user.repositories.pageInfo.hasNextPage ? user.repositories.pageInfo.endCursor : null;
  } while (cursor);
  if (!contributions?.contributionCalendar?.weeks?.length) throw new Error('No contribution calendar returned; leaving previous cards untouched');
  return { repos, contributions };
}

export function renderStats({ repos, contributions }) {
  const stats = [
    ['Contributions', contributions.contributionCalendar.totalContributions],
    ['Commits', contributions.totalCommitContributions],
    ['Pull requests', contributions.totalPullRequestContributions],
    ['Public repositories', repos.length],
  ];
  const body = stats.map(([label, value], i) => {
    const x = 22 + (i % 2) * 195;
    const y = 71 + Math.floor(i / 2) * 77;
    return txt(x,y,fmt.format(value),`font-size="28" font-weight="700" fill="${C.accent}"`) +
      txt(x,y+23,label,`font-size="12" fill="${C.muted}"`);
  }).join('') + txt(22, 205, 'Activity: past year · repositories: current', `font-size="11" fill="${C.muted}"`);
  return panel(430, 225, 'GitHub activity', body,
    stats.map(([label,value]) => `${label}: ${fmt.format(value)}`).join('; '));
}

export function renderLanguages({ repos }) {
  const langs = aggregateLanguages(repos);
  let x = 22;
  const bar = langs.map(lang => {
    const width = lang.share * 386;
    const output = `<rect x="${x.toFixed(2)}" y="52" width="${width.toFixed(2)}" height="13" fill="${lang.color}"/>`;
    x += width;
    return output;
  }).join('');
  const labels = langs.map((lang, i) => {
    const col = i % 2, row = Math.floor(i / 2), x = col * 195 + 22, y = row * 35 + 97;
    const name = lang.name.length > 15 ? lang.name.slice(0, 14) + '…' : lang.name;
    return `<circle cx="${x+5}" cy="${y-4}" r="5" fill="${lang.color}"/>` +
      txt(x+16, y, name, 'font-size="12"') +
      txt(x+181, y, (lang.share*100).toFixed(1)+'%', `font-size="12" text-anchor="end" font-weight="600" fill="${C.accent}"`);
  }).join('');
  return panel(430,225,'Languages', bar + labels +
    (!langs.length ? txt(22,104,'No language data available','font-size="13"') : '') +
    txt(22,205,'Public non-fork repositories · code bytes',`font-size="11" fill="${C.muted}"`),
    langs.map(l => `${l.name}: ${(l.share*100).toFixed(1)}%`).join('; ') || 'No language data available');
}

function calendarData({ contributions }) {
  const calendar = contributions.contributionCalendar;
  const cells = calendar.weeks.flatMap((week, w) => week.contributionDays.map(day => ({
    w, ...day,
  })));
  const max = Math.max(0, ...cells.map(d => d.contributionCount));
  if (calendar.weeks.length > 55 || !cells.length ||
      cells.some(d => !Number.isInteger(d.weekday) || d.weekday < 0 || d.weekday > 6 || !Number.isInteger(d.contributionCount) || d.contributionCount < 0))
    throw new Error('Unexpected calendar format');
  const dateRange = `${cells[0].date} — ${cells.at(-1).date}`;
  return { cells, max, dateRange, total: calendar.totalContributions };
}
const heatColor = (count,max) => C.heat[count === 0 ? 0 : Math.min(4, Math.ceil(count / Math.max(1,max) * 4))];

export function renderHeatmap(profile) {
  const {cells,max,dateRange,total} = calendarData(profile);
  const squares = cells.map(d =>
    `<rect x="${61+d.w*14.5}" y="${70+d.weekday*14.5}" width="11.5" height="11.5" rx="2" fill="${heatColor(d.contributionCount,max)}"><title>${escapeXML(d.date)}: ${d.contributionCount} contributions</title></rect>`
  ).join('');
  let lastMonth = '';
  const months = [];
  const monthFmt = new Intl.DateTimeFormat('en-US', {month:'short',timeZone:'UTC'});
  for (const d of cells) {
    const month = d.date.slice(0,7);
    if (month !== lastMonth && d.w >= (months.at(-1)?.w ?? -4) + 3 && d.w < 53) {
      months.push({w:d.w,label:monthFmt.format(new Date(d.date+'T12:00:00Z'))});
      lastMonth = month;
    }
  }
  const monthLabels = months.map(m => txt(61+m.w*14.5,62,m.label,`font-size="10" fill="${C.muted}"`)).join('');
  const dayLabels = [['Mon',1],['Wed',3],['Fri',5]].map(([name,y])=>txt(22,79+y*14.5,name,`font-size="10" fill="${C.muted}"`)).join('');
  const legend = C.heat.map((color,i)=>`<rect x="${738+i*14}" y="186" width="11.5" height="11.5" rx="2" fill="${color}"/>`).join('');
  return panel(880,218,'Contribution calendar',
    txt(858,32,fmt.format(total)+' contributions',`font-size="13" text-anchor="end" fill="${C.accent}"`) + monthLabels+dayLabels+squares+
    txt(22,196,dateRange,`font-size="11" fill="${C.muted}"`)+txt(730,196,'Less','font-size="10" text-anchor="end"')+legend+txt(855,196,'More','font-size="10" text-anchor="end"'),
    `${fmt.format(total)} contributions during ${dateRange}`);
}

export function render3D(profile) {
  const {cells,max,dateRange} = calendarData(profile);
  // Front rows paint over back rows to preserve the apparent depth.
  const blocks = [...cells].sort((a,b)=>a.weekday-b.weekday || a.w-b.w).map(d => {
    const x = 28+d.w*14+d.weekday*6, y = 161+d.weekday*9;
    const h = d.contributionCount ? Math.max(2, Math.round(d.contributionCount / Math.max(max,1)*104)) : 0;
    const top = y-h, c = heatColor(d.contributionCount,max);
    const base = `<path d="M${x} ${y}l11 0 5 7-11 0z" fill="#2B2340" stroke="#1B152B" stroke-width=".5"/>`;
    if (!h) return base;
    return base + `<g><title>${escapeXML(d.date)}: ${d.contributionCount} contributions</title><path d="M${x} ${top}l11 0v${h}h-11z" fill="${c}" opacity=".72"/><path d="M${x+11} ${top}l5 7v${h}l-5-7z" fill="${c}" opacity=".45"/><path d="M${x} ${top}l11 0 5 7-11 0z" fill="${c}" stroke="#E9D5FF" stroke-opacity=".12" stroke-width=".5"/></g>`;
  }).join('');
  return panel(880,254,'Contributions in 3D',
    txt(858,32,'Daily activity',`font-size="13" text-anchor="end" fill="${C.accent}"`)+blocks+
    txt(22,239,dateRange,`font-size="11" fill="${C.muted}"`)+txt(858,239,`Height scaled to peak: ${max} contributions/day`,`font-size="11" text-anchor="end" fill="${C.muted}"`),
    `Isometric daily contribution calendar from ${dateRange}; highest day: ${max} contributions`);
}

export function renderAll(profile) {
  return {
    [files[0]]:renderStats(profile), [files[1]]:renderLanguages(profile),
    [files[2]]:renderHeatmap(profile), [files[3]]:render3D(profile),
  };
}

export function renderPending() {
  const placeholders = [
    [files[0],430,225,'GitHub activity','Contribution statistics'],
    [files[1],430,225,'Languages','Public repository language data'],
    [files[2],880,142,'Contribution calendar','GitHub-visible daily activity'],
    [files[3],880,142,'Contributions in 3D','Daily contributions visualized in 3D'],
  ];
  return Object.fromEntries(placeholders.map(([file,w,h,title,detail]) => [file,panel(w,h,title,
    `<path d="M22 54H${w-22}" stroke="${C.stroke}"/><circle cx="29" cy="80" r="4" fill="${C.accent}"/>`+
    txt(41,85,'Awaiting first refresh',`font-size="15" font-weight="600" fill="${C.accent}"`)+
    txt(22,111,detail,`font-size="12" fill="${C.muted}"`)+
    (h>150 ? txt(22,205,'Scheduled workflow runs after publication.',`font-size="11" fill="${C.muted}"`) : ''),
    `${detail}. Awaiting first refresh after publication.`)]));
}

export async function writeCards(cards, output = 'profile') {
  await mkdir(output,{recursive:true});
  await Promise.all(Object.entries(cards).map(([file,content]) => writeFile(resolve(output,file),content)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const pending = process.argv.includes('--pending');
  const cards = pending ? renderPending() : renderAll(await fetchProfile(process.env.GITHUB_ACTOR_LOGIN,process.env.GITHUB_TOKEN));
  await writeCards(cards);
  console.log(`Wrote ${Object.keys(cards).length} profile activity cards.`);
}
