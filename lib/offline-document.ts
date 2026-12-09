/** Self-contained fallback: must still work without cached React/Next chunks. */
export const offlineDocument = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Amida — Offline</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f5f1;color:#193039;font:16px/1.5 system-ui,sans-serif;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px}
main{width:100%;max-width:400px;text-align:center;background:#fffefa;border:1px solid #dfe4df;border-radius:20px;padding:32px 24px}h1{font-size:24px;line-height:1.2;margin:16px 0}p{color:#5d6e76;margin:0}button{font:inherit;min-height:44px;margin-top:24px;padding:10px 24px;border:0;border-radius:10px;background:#193039;color:white;cursor:pointer}button:focus-visible{outline:3px solid #997a37;outline-offset:4px}.brand{font-family:Georgia,serif;font-size:30px}
@media(prefers-color-scheme:dark){body{background:#12232a;color:#f6f5f1}main{background:#193039;border-color:#42545b}p{color:#b9c5c9}button{background:#edf1ed;color:#193039}}
</style></head><body><main><div class="brand" aria-label="Amida">amida.</div><h1 id="title">You’re offline</h1><p id="description">Check your internet connection and try again.</p><button id="retry" type="button">Try again</button></main>
<script>
const swedish=document.cookie.split(';').some(part=>part.trim()==='NEXT_LOCALE=sv');
if(swedish){document.documentElement.lang='sv';document.getElementById('title').textContent='Du är offline';document.getElementById('description').textContent='Kontrollera din internetanslutning och försök igen.';document.getElementById('retry').textContent='Försök igen';}
document.getElementById('retry').addEventListener('click',()=>window.location.reload());
</script></body></html>`
