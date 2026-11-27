"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {ArrowLeft,ArrowRight,ChevronLeft,ChevronRight,Gift,Layers,Package,RotateCcw,Scissors,Volume2,VolumeX} from "lucide-react";
import {cardById,collectCards,decks,drawPack} from "@/lib/game/catalog";
import {enableSound,sound} from "@/lib/game/sound";
const PackScene=dynamic(()=>import("./PackScene"),{ssr:false});
const CardTheater=dynamic(()=>import("./CardTheater"),{ssr:false});
export default function PackRoom(){
  const [tier,setTier]=useState(0),[selected,setSelected]=useState(0),[phase,setPhase]=useState<"choose"|"sealed"|"opening"|"reveal"|"summary">("choose"),[pulled,setPulled]=useState<number[]>([]),[inspect,setInspect]=useState<number[]|null>(null),[audio,setAudio]=useState(false),[saveError,setSaveError]=useState(false);
  const timer=useRef<ReturnType<typeof setTimeout>>(),opening=useRef(false),saved=useRef(false),swipe=useRef(0);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  function open(){if(opening.current||phase!=="sealed")return;opening.current=true;setPulled(drawPack());setPhase("opening");sound("pack");timer.current=setTimeout(()=>{setPhase("reveal");sound("rare");},1450);}
  function collect(){if(!saved.current){try{collectCards(pulled);saved.current=true;setSaveError(false);}catch{setSaveError(true);}}setPhase("summary");}
  function reset(){clearTimeout(timer.current);opening.current=false;saved.current=false;setPulled([]);setSaveError(false);setPhase("choose");}
  return <div className={`pack-room pack-phase-${phase}`}>
    <div className="pack-room-top"><Link className="back-link" href="/"><ArrowLeft size={16} aria-hidden="true"/>Back to arena</Link><div className="arena-heading-actions"><span className="local-badge"><Gift size={13} aria-hidden="true"/>Free local pack</span><button type="button" className="round-button" aria-label={audio?"Mute sound":"Enable sound"} onClick={()=>{setAudio(!audio);enableSound(!audio);}}>{audio?<Volume2 size={17} aria-hidden="true"/>:<VolumeX size={17} aria-hidden="true"/>}</button></div></div>
    {phase!=="summary"&&phase!=="reveal"&&<><div className="pack-title"><span className="eyebrow"><Package size={13} aria-hidden="true"/>Booster packs</span><h1>{phase==="sealed"?"Break the seal":phase==="opening"?"Opening pack…":"Pick a booster pack"}</h1><p>{phase==="sealed"?"Swipe across the seal or tap Open below.":"Choose a class, inspect the pack, and reveal five cards."}</p></div>
      <div className="pack-type-tabs">{decks.map((d,i)=><button type="button" key={d.name} className={i===tier?"selected":""} disabled={phase!=="choose"} onClick={()=>{setTier(i);sound("flip");}}><span style={{background:d.color}}/>{d.name}</button>)}</div>
      <div className="pack-stage"><div className="pack-halo"/><PackScene tier={tier} phase={phase==="choose"?"choose":phase==="sealed"?"sealed":"opening"} selected={selected} onSelect={(id)=>{setSelected(id);sound("flip");}}/>
        {phase==="sealed"&&<div className="rip-guide" aria-hidden="true" onPointerDown={e=>{swipe.current=e.clientX;e.currentTarget.setPointerCapture(e.pointerId);}} onPointerUp={e=>{if(Math.abs(e.clientX-swipe.current)>55)open();}}><span/><Scissors size={21}/><span/><small>Swipe to open</small></div>}
        {phase==="opening"&&<div className="pack-open-flash"/>}
      </div>
      <div className="pack-actions">{phase==="choose"?<><div className="pack-picker"><button type="button" className="round-button" aria-label="Previous pack" onClick={()=>setSelected((selected+9)%10)}><ChevronLeft size={19} aria-hidden="true"/></button><span className="tabular">Pack <b>{String(selected+1).padStart(2,"0")}</b><i>/ 10</i></span><button type="button" className="round-button" aria-label="Next pack" onClick={()=>setSelected((selected+1)%10)}><ChevronRight size={19} aria-hidden="true"/></button></div><button type="button" className="primary-button" onClick={()=>{setPhase("sealed");sound("flip");}}>Select pack<ArrowRight size={17} aria-hidden="true"/></button><small>Drag to rotate · 5 cards in every pack</small></>:phase==="sealed"?<><button type="button" className="primary-button" onClick={open}><Scissors size={17} aria-hidden="true"/>Open pack</button><button type="button" className="text-button" onClick={()=>setPhase("choose")}>Choose a different pack</button></>:<span className="opening-copy">Revealing cards…</span>}</div>
      <p className="pack-disclaimer">Free local packs. Pulled cards are stored in this browser.</p>
    </>}
    {phase==="reveal"&&<CardTheater ids={pulled} title="Pack contents" pack onDone={collect}/>}
    {phase==="summary"&&<section className="pack-summary"><div className="summary-mark"><Package size={26} aria-hidden="true"/></div><span className="eyebrow">5 cards pulled</span><h1>Added to your collection</h1><p>{saveError?"Browser storage is unavailable. You can still inspect these cards below.":"Your new cards have been saved to this browser."}</p><div className="pack-results">{pulled.map((id,i)=>{const card=cardById(id);return <button type="button" className={`result-card ${card.rarity==="Holo Rare"?"holo":""}`} key={i} style={{animationDelay:`${i*130}ms`}} onClick={()=>setInspect([id])}><img src={card.src} alt={card.name} width={600} height={825}/><b>{card.name}</b><small>{card.rarity}</small></button>;})}</div><div className="summary-actions"><button type="button" className="primary-button" onClick={reset}><RotateCcw size={16} aria-hidden="true"/>Open another pack</button><Link className="subtle-button" href="/collection"><Layers size={16} aria-hidden="true"/>View collection<ArrowRight size={16} aria-hidden="true"/></Link></div></section>}
    {inspect&&<CardTheater ids={inspect} title="Card details" inspection onDone={()=>setInspect(null)}/>}
  </div>;
}
