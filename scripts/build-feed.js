// Local build: write jobs.json (used by the page as an offline snapshot) and print the digest.
import { writeFileSync } from 'node:fs';
import { collect, telegramDigest } from '../lib/collect.js';

const feed = await collect({ limit: 80 });
writeFileSync(new URL('../jobs.json', import.meta.url), JSON.stringify(feed, null, 2));
console.log(`pulled ${feed.total_pulled} · unique ${feed.total_unique} · shown ${feed.jobs.length} in ${feed.took_ms}ms`);
for (const s of feed.sources) console.log(` - ${s.name}: ${s.ok ? s.count + ' jobs' : 'FAILED ' + s.error}`);
console.log('\n--- top 8 ---');
for (const j of feed.jobs.slice(0, 8)) console.log(`${j.score}\t${j.method}\t${j.title} @ ${j.company} (${j.location})`);
console.log('\n--- digest preview ---\n' + telegramDigest(feed, { top: 3, boardUrl: 'https://example.com' }));
