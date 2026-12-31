#!/bin/sh
# Test the actual runtime image on a new, disposable ledger volume. No live
# service, wallet, production mount, published port or network is needed.
set -eu
image="faucet-smoke-$(node -p 'crypto.randomUUID()')"
volume=
container=
cleanup() {
  if [ -n "$container" ]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
  if [ -n "$volume" ]; then docker volume rm "$volume" >/dev/null 2>&1 || true; fi
  docker image rm "$image" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 1' INT TERM
docker build --tag "$image" .
volume=$(docker volume create)
# Mount test modules read-only. Neither is needed as uncompiled TS in the shipped image.
check_ledger() {
  docker run --rm -i --network none --volume "$volume:/data" \
    --mount "type=bind,source=$PWD/src/server/ledger.ts,target=/tmp/ledger.ts,readonly" \
    --mount "type=bind,source=$PWD/src/server/storage.ts,target=/tmp/storage.ts,readonly" \
    "$image" node --input-type=module - "$1" <<'JS'
import assert from 'node:assert/strict'
import { Ledger } from '/tmp/ledger.ts'
import { validateStorage } from '/tmp/storage.ts'
const file='/data/smoke.db'
assert.notEqual(process.getuid(),0)
assert(validateStorage(file))
assert(!validateStorage('/app/smoke.db'))
const ledger=new Ledger(file)
const tx={chain:'test',id:'one',address:'recipient',ip:'shared',amount:1n,
  policy:{maxPerAddress:1,maxPerIp:2,cooldownHours:24,dailyBudget:10n}}
if(process.argv[2]==='seed') {
  assert.equal(ledger.reserve(tx),'ok')
  ledger.signed(tx.id,'mock-hash',1n,9n)
} else {
  assert.equal(ledger.get(tx.id)?.status,'pending')
  assert.equal(ledger.reserve({...tx,id:'two'}),'busy')
  ledger.finish(tx.id,'confirmed')
  assert.equal(ledger.reserve({...tx,id:'two'}),'address')
  assert.equal(ledger.feeSpent(tx.chain),1n)
}
ledger.close()
JS
}
check_ledger seed
docker run --rm --network none --volume "$volume:/data" -e DATABASE_PATH=/data/smoke.db \
  "$image" node scripts/claims.mjs list | grep -q 'mock-hash'
check_ledger recover
docker run --rm --network none \
  --mount "type=bind,source=$PWD/src/server/storage.ts,target=/tmp/storage.ts,readonly" \
  "$image" node --input-type=module -e "import {validateStorage} from '/tmp/storage.ts'; if (validateStorage('/data/smoke.db')) process.exit(1)"
container=$(docker run -d --network none --volume "$volume:/data" -e FAUCET_MODE=mock "$image")
docker exec -i --user node "$container" node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
const url='http://127.0.0.1:3000'
for(let i=0;i<40;i++){
  if(await fetch(url+'/api/live').then(r=>r.ok).catch(()=>false)) break
  await wait(500)
}
const health=await fetch(url+'/api/health')
assert(health.ok && (await health.json()).ok)
const page=await fetch(url+'/')
assert(page.ok)
const html=await page.text()
assert.match(html,/Demo mode|演示模式/)
const logo=html.match(/<img [^>]*src="(\/branding\/[^"]+)"/)
assert(logo && (await fetch(url+logo[1])).ok)
const asset=html.match(/"(\/_next\/static\/[^"]+?\.js)"/)
assert(asset && (await fetch(url+asset[1])).ok)
console.log('Docker mock, assets, mount guard and SQLite recovery across containers passed.')
JS
