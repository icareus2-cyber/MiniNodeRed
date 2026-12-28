"""Repeats what a user does, in random order, and checks after every step that the project
still makes sense: parts and ticks on the board and the boxes in the program belong together,
nothing is left without a value, no box lies on another, and Undo gives back what was there.

  1. Start a server of its own:  PORT=3599 DB_PATH=walk/w.sqlite node server.js
  2. pip install playwright; playwright install chromium
  3. python tools/walktest.py [first seed] [last seed]      (0 25 when left out)

It prints each kind of mistake once, with its seed and the last steps before it."""
import os, random, sys
from playwright.sync_api import sync_playwright

URL = os.environ.get("WALK_URL", "http://127.0.0.1:3599/")
first = int(sys.argv[1]) if len(sys.argv) > 1 else 0
last = int(sys.argv[2]) if len(sys.argv) > 2 else 25
JS = r"""
window.W={
 st:()=>JSON.stringify([flow.nodes.map(n=>[n.type,n.label,n.extra?1:0]).sort(),flow.uses||[],(flow.parts||[]).map(p=>p.name).sort(),flow.edges.length]),
 full:()=>JSON.stringify({n:flow.nodes,e:flow.edges,u:flow.uses,p:flow.parts}),
 check:()=>{const bad=[];const ids=new Set(flow.nodes.map(n=>n.id));
  for(const e of flow.edges) if(!ids.has(e.from)||!ids.has(e.to)) bad.push('dangling wire');
  if(new Set(flow.edges.map(e=>e.from+'>'+e.to+'>'+(e.port||0))).size!==flow.edges.length) bad.push('double wire');
  for(const u of CHIP_USES){const on=(flow.uses||[]).includes(u.id);const have=useNodes(u);
    if(on) for(const [,label,type,protocol] of u.boxes) if(!have.some(n=>n.type===type)) bad.push(u.id+' ticked without '+label);
    if(!on&&have.length) bad.push(u.id+' not ticked but '+have.map(n=>n.name));}
  for(const n of flow.nodes){ if(n.extra&&!ids.has(n.extra)) bad.push('orphan '+n.label);
    const c=catalog[n.type]; const into=flow.edges.some(e=>e.to===n.id);
    if(!into&&!c.source&&!c.standalone&&!staysAlone(n)&&boxDir(n)!=='in') bad.push('gets nothing: '+n.label);
    for(const m of flow.nodes) if(m!==n&&m.id<n.id&&onTab(m)&&onTab(n)&&Math.abs(m.x-n.x)<60&&Math.abs(m.y-n.y)<40) bad.push('on top: '+m.label+' / '+n.label);}
  if(new Set(flow.nodes.map(n=>n.name)).size!==flow.nodes.length) bad.push('same name twice');
  for(const p of flow.parts||[]) if(!flow.nodes.some(n=>isPinNode(n)&&pinNodeSignal(n)?.part?.id===p.id)) bad.push('part without box '+p.name);
  return [...new Set(bad)]},
 tick:(u)=>{const b=document.querySelector(`.cpu-use input[data-use=${u}]`);if(!b)return 'skip';b.click()},
 part:(t)=>{const b=[...document.querySelectorAll('#partPalette .palette-node')].find(b=>b.querySelector('b')?.textContent==t);if(!b||b.disabled)return 'skip';b.click()},
 delNode:(r)=>{const L=flow.nodes;if(!L.length)return 'skip';const n=L[Math.floor(r*L.length)];selectNodes([n.id],n.id);const l=n.label;deleteSelectedNode();return l},
 delSome:(r,q)=>{const L=flow.nodes;if(L.length<2)return 'skip';const k=r>0.7?L.map(n=>n.id):L.filter((n,i)=>(i*7+Math.floor(q*13))%3===0).map(n=>n.id);if(k.length<2)return 'skip';selectNodes(k);deleteSelectedNode();return k.length+' boxes'},
 delPart:(r)=>{const L=flow.parts||[];if(!L.length)return 'skip';const p=L[Math.floor(r*L.length)];deletePart(p.id);return p.name},
 step:(r,q)=>{const L=flow.nodes.filter(canGoOn);if(!L.length||flow.nodes.length>16)return 'skip';const n=L[Math.floor(r*L.length)];const S=stepsFor(sendsKind(n));const s=S[Math.floor(q*S.length)];const x=addStep(n,s,firstValues(s));return n.label+' + '+s.id+(typeof x==='string'?' !'+x:'')},
 undo:()=>undo()};
"""
p = sync_playwright().start()
b = p.chromium.launch(executable_path=os.environ.get("CHROME") or None)
g = b.new_page(viewport={"width": 1600, "height": 950})
g.on("pageerror", lambda e: print("PAGE ERROR", e))
g.on("dialog", lambda d: d.accept())


def fresh():
    g.goto(URL)
    g.wait_for_timeout(1500)
    g.evaluate("""()=>{flow={name:'t',nodes:[],edges:[]};$('board').value='freenove-s3cam';$('board').dispatchEvent(new Event('change',{bubbles:true}));changed();render()}""")
    g.wait_for_timeout(300)


def go(js,*a): 
    r=g.evaluate(js,list(a)); g.wait_for_timeout(15); return r
seeds=range(first, last); found={}
for seed in seeds:
    R=random.Random(seed); fresh(); g.evaluate(JS); log=[]
    for k in range(28):
        op=R.choice(['tick','tick','part','part','cam','step','step','step','delNode','delNode','delPart','delSome'])
        before=g.evaluate("W.full()")
        if op=='tick': a=R.choice(['mqtt','web','espnow','local','ble']); x=go("([u])=>W.tick(u)",a)
        elif op=='part': a=R.choice(['Button / switch','LED','DS18B20 temperature','Servo motor','Inject','Terminal','Relay']); x=go("([u])=>W.part(u)",a)
        elif op=='cam': a='';x=go("()=>{const b=[...cameraPalette.querySelectorAll('button')].find(b=>b.dataset.type=='camera');if(!b||b.disabled||flow.nodes.some(isCamera))return 'skip';b.click()}")
        elif op=='delSome': a='';x=go("([r,q])=>W.delSome(r,q)",R.random(),R.random())
        elif op=='step': a='';x=go("([r,q])=>W.step(r,q)",R.random(),R.random())
        else: a='';x=go("([r])=>W.%s(r)"%op,R.random())
        g.evaluate("()=>{if($('modal').open)$('modal').close()}")
        if x=='skip': continue
        log.append(f"{op} {a} {x or ''}".strip())
        bad=g.evaluate("W.check()")
        after=g.evaluate("W.full()")
        if after!=before:
            g.evaluate("()=>undo()"); g.wait_for_timeout(10)
            if g.evaluate("W.full()")!=before: bad.append('undo differs')
            # redo by restoring
            g.evaluate("(s)=>{const o=JSON.parse(s);flow.nodes=o.n;flow.edges=o.e;if(o.u)flow.uses=o.u;else delete flow.uses;if(o.p)flow.parts=o.p;else delete flow.parts;changed();render();undoRebase()}",after)
        for b_ in bad:
            key=op+' '+b_.split(':')[0]
            if key not in found: found[key]=(seed,b_,log[-6:]); 
        if bad: break
for k,v in found.items(): print(k,'|',v)
print('mistakes:', len(found))
b.close()
p.stop()
sys.exit(1 if found else 0)
