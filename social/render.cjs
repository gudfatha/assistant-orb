// Render branded Instagram slides (1080x1350) from a JSON post file.
// Usage: node render.cjs post.json outdir
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
(async () => {
  const [, , file, out] = process.argv; const post = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1080, height: 1350 } });
  const files = [];
  for (const [i, s] of post.slides.entries()) {
    const d = { ...s, dre: post.dre, page: post.slides.length > 1 ? `${i + 1} / ${post.slides.length}` : '' };
    await p.goto('file://' + path.resolve(__dirname, 'card.html') + '?d=' + encodeURIComponent(JSON.stringify(d)));
    await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(150);
    const f = path.join(out, `${post.id}-${i + 1}.jpg`); await p.screenshot({ path: f, type: 'jpeg', quality: 92 }); files.push(f);
  }
  await b.close(); console.log(files.join('\n'));
})();
