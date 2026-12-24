// The two added sources and the Egypt-eligibility read. The mappers are pure so they can be
// tested against saved payloads without touching the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapWorkingNomads, mapWeWorkRemotely } from '../lib/sources.js';
import { egyptEligibility } from '../lib/rank.js';

test('Working Nomads rows become normalised jobs', () => {
  const jobs = mapWorkingNomads([
    {
      url: 'https://www.workingnomads.com/job/go/2115893/',
      title: 'Senior React Developer',
      company_name: 'lemon.io',
      category_name: 'Development',
      tags: 'react,typescript,frontend',
      location: 'Europe, Middle East, Morocco, South Africa',
      pub_date: '2026-12-21T14:42:35-05:00',
      description: '<p>Build <b>React</b> apps</p>',
    },
  ]);
  assert.equal(jobs.length, 1);
  const j = jobs[0];
  assert.equal(j.id, 'workingnomads-2115893');
  assert.equal(j.title, 'Senior React Developer');
  assert.equal(j.company, 'lemon.io');
  assert.deepEqual(j.tags, ['react', 'typescript', 'frontend']);
  assert.equal(j.description, 'Build React apps');
  assert.match(j.posted_at, /^2026-12-21/);
});

test('We Work Remotely items split company from title and keep the region', () => {
  const xml = `<rss><channel><item>
    <title><![CDATA[Example Co: Front-End Developer]]></title>
    <region>Anywhere in the World</region>
    <country>Egypt</country>
    <category>Front-End Programming</category>
    <type>Full-Time</type>
    <link>https://weworkremotely.com/remote-jobs/example-front-end?utm_source=rss</link>
    <pubDate>Wed, 28 Oct 2026 21:42:43 +0000</pubDate>
    <description><![CDATA[<p>React and TypeScript</p>]]></description>
  </item></channel></rss>`;
  const jobs = mapWeWorkRemotely(xml);
  assert.equal(jobs.length, 1);
  const j = jobs[0];
  assert.equal(j.title, 'Front-End Developer');
  assert.equal(j.company, 'Example Co');
  assert.equal(j.location, 'Anywhere in the World · Egypt');
  assert.equal(j.url, 'https://weworkremotely.com/remote-jobs/example-front-end');
  assert.equal(j.id, 'wwr-remote-jobs-example-front-end');
  assert.equal(egyptEligibility(j), 'yes');
});

test('Egypt eligibility is read from the region wording, and says unknown when it cannot tell', () => {
  assert.equal(egyptEligibility({ location: 'Anywhere in the World' }), 'yes');
  assert.equal(egyptEligibility({ location: 'Egypt' }), 'yes');
  assert.equal(egyptEligibility({ location: 'Middle East' }), 'yes');
  assert.equal(egyptEligibility({ location: 'Africa' }), 'yes');
  assert.equal(egyptEligibility({ location: 'United States only' }), 'no');
  assert.equal(egyptEligibility({ location: 'Europe' }), 'unknown');
  assert.equal(egyptEligibility({ location: '' }), 'unknown');
  assert.equal(egyptEligibility({}), 'unknown');
});
