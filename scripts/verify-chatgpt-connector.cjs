// Optional browser regression checks: node scripts/verify-chatgpt-connector.cjs
// Uses only local HTML fixtures; no ChatGPT session or network is needed.
const assert=require('node:assert/strict');
// Short grace so the blank-reply check below finishes in seconds.
process.env.CHATGPT_BLANK_REPLY_GRACE_MS = '1000';
delete process.env.CHATGPT_MODEL;
const {launchBrowser}=require('../src/browser');
const fixtureWarnings = [];
require('../src/logger').child = () => ({
  info() {},
  warn(details) { fixtureWarnings.push(details); },
  error(details) { fixtureWarnings.push(details); },
});
const client=require('../src/chatgptClient');
(async()=>{
 const {browser}=await launchBrowser({headless:true});
 try {
 const p=await browser.newPage();
 for(const variant of ['data-message-author-role','data-turn','data-role', 'data-markdown-text-style']) {
 await p.setContent(`<article data-turn="user"><div class="markdown">prompt JSON</div></article><article ${variant}="${variant === "data-markdown-text-style" ? "assistant-message" : "assistant"}" data-testid="conversation-turn-1"><div class="markdown">{"title":"IVR hours"}</div><button>Copy</button></article>`);
 assert.deepEqual(await client.readAssistantSnapshot(p),{count:1,text:'{"title":"IVR hours"}'});
 }
 for(const kind of ['native','current']) for(const effort of ['instant','medium','high']) {
 const pickerLabel = kind === 'current' ? 'Select ChatGPT model' : 'Thinking effort';
 await p.setContent(`<form><button aria-label="${pickerLabel}" aria-haspopup="menu" type="button" onclick="toggle()">${pickerLabel}</button></form>
 <div data-radix-popper-content-wrapper hidden id="picker" data-model-picker-view="simple"><div role="menuitem" tabindex="0" data-model-picker-view-toggle="true" onclick="models()"><span id="effort" data-effort-only="true">Instant</span></div>${kind==='native' ? '<input type="range" role="slider" id="slider" min="0" max="5" value="0" aria-valuenow="0" aria-valuetext="Instant">' : '<div id="slider" role="menuitem" tabindex="-1" data-reasoning-slider="true" aria-label="Power"></div>'}</div>
 <div role="menu" id="models" hidden><button role="menuitemradio" aria-checked="false" onclick="window.chosen=this.textContent;this.setAttribute('aria-checked','true');document.querySelector('#picker').setAttribute('data-model-picker-view','simple');document.querySelector('#picker').hidden=true;document.querySelector('#models').hidden=true">GPT-6</button><button role="menuitemradio">GPT-5.6 Luna</button></div>
 <script>
 var levels=['Instant','Low','Medium','High','Extra High','Pro'];
 function toggle(){document.querySelector('#picker').hidden=!document.querySelector('#picker').hidden;document.querySelector('#models').hidden=true}
 function models(){var picker=document.querySelector('#picker');var advanced=picker.getAttribute('data-model-picker-view')==='advanced';picker.setAttribute('data-model-picker-view',advanced?'simple':'advanced');document.querySelector('#models').hidden=advanced}
 document.addEventListener('keydown',e=>{if(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='m'){e.preventDefault();toggle()}if(e.key==='Escape'){document.querySelector('#picker').hidden=true;document.querySelector('#models').hidden=true}});
 document.querySelector('#slider').addEventListener('input',e=>{const slider=e.target;slider.setAttribute('aria-valuenow',slider.value);slider.setAttribute('aria-valuetext',levels[slider.value]);document.querySelector('#effort').textContent=levels[slider.value]});
 document.querySelector('[data-model-picker-view-toggle]').addEventListener('keydown',e=>{if(e.key==='Enter')models()});
 var current=0;
 document.querySelector('#slider').addEventListener('keydown',e=>{if(!e.target.hasAttribute('data-reasoning-slider'))return;if(e.key==='ArrowRight')current=Math.min(5,current+1);if(e.key==='ArrowLeft')current=Math.max(0,current-1);document.querySelector('#effort').textContent=levels[current]});
 </script>`);
 await client.selectLatestModel(p,effort).catch(async e=>{console.log('STATE',await p.locator('#slider').evaluate(e=>({value:e.value,html:e.outerHTML})));throw e});
 assert.equal(await p.locator('#effort').innerText(),client.thinkingLevelLabel(effort));
 assert.equal(await p.evaluate(()=>window.chosen),'GPT-6');
 }
 // Legacy flat menus still choose the requested effort before the model.
 for (const effort of ['instant', 'medium', 'high']) {
   await p.setContent(`<form><button type="button" aria-label="Thinking effort" aria-haspopup="menu" onclick="picker.hidden=!picker.hidden">Thinking effort</button></form>
     <div id="picker" role="menu" hidden>${['Instant','Medium','High','Latest','GPT-6','GPT-5.6 Sol'].map(label => `<button role="menuitemradio" aria-checked="false" onclick="window.choices.push(this.textContent);picker.hidden=true">${label}</button>`).join('')}</div>
     <script>window.choices=[];document.addEventListener('keydown',e=>{if(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='m')picker.hidden=!picker.hidden;if(e.key==='Escape')picker.hidden=true});</script>`);
   await client.selectLatestModel(p, effort);
   assert.deepEqual(await p.evaluate(() => window.choices), [client.thinkingLevelLabel(effort), 'GPT-6']);
 }
 assert.deepEqual(fixtureWarnings, [], 'fixture selection must succeed without falling back');
 // A missing pin fails even when other model labels are available.
 await p.getByRole('menuitemradio', { name: 'GPT-6', exact: true, includeHidden: true })
   .evaluate(el => el.remove());
 await assert.rejects(client.selectLatestModel(p, 'instant'), {
   pinnedModelMissing: true,
   availableLabels: ['Instant', 'Medium', 'High', 'Latest', 'GPT-5.6 Sol'],
 });
 assert.deepEqual(await p.evaluate(() => window.choices), ['High', 'GPT-6', 'Instant']);
 // A finished reply with no text fails fast instead of waiting out the timeout.
 await p.setContent(`<div data-talvt-turn-state="complete"><div data-turn="assistant"><div data-markdown-text-style="assistant-message"></div></div></div>`);
 const blankStart = Date.now();
 await assert.rejects(client.waitForResponseComplete(p, 60000, { count: 0, text: '' }), client.EmptyReplyError);
 assert.ok(Date.now() - blankStart < 30000, 'blank reply must not wait for the full timeout');
 // The same empty turn while ChatGPT is still streaming is NOT a blank reply.
 await p.setContent(`<div data-talvt-turn-state="streaming"><div data-turn="assistant"><div data-markdown-text-style="assistant-message"></div></div></div>`);
 await assert.rejects(client.waitForResponseComplete(p, 20000, { count: 0, text: '' }), /did not finish responding/);
 console.log('PASS: response wrappers, blank-reply detection, Instant/Medium/High controls, and model selection and missing-model handling');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
