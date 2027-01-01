import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('homepage brand graph establishes TenZora as the site entity', async () => {
  const rawHtml = await fs.readFile(new URL('../index.html', import.meta.url), 'utf8');
  // index.html carries the Vite %VITE_SITE_URL% placeholder; production
  // fallback (.env.production) is tenzoraonline.cv.
  const html = rawHtml.split('%VITE_SITE_URL%').join('https://tenzoraonline.cv');
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(match => JSON.parse(match[1]));
  const graph = scripts.flatMap(item => item['@graph'] || [item]);
  const organization = graph.find(item => item['@type'] === 'Organization' && item['@id'] === 'https://tenzoraonline.cv/#organization');
  const brand = graph.find(item => item['@type'] === 'Brand' && item['@id'] === 'https://tenzoraonline.cv/#brand');
  const website = graph.find(item => item['@type'] === 'WebSite' && item['@id'] === 'https://tenzoraonline.cv/#website');

  assert.equal(organization.name, 'TenZora');
  assert.equal(organization.brand['@id'], 'https://tenzoraonline.cv/#brand');
  assert.equal(brand.name, 'TenZora');
  assert.equal(website.publisher['@id'], 'https://tenzoraonline.cv/#organization');
  assert.equal(website.potentialAction.target, 'https://tenzoraonline.cv/browse?search={search_term_string}');
  assert.doesNotMatch(JSON.stringify(graph), /tenzora\.top|anixo\.buzz/);
});
