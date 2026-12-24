import type {Section} from './trainer';
import {validPlan} from './trainerProgress';

export type Drill=Pick<Section,'name'|'from'|'to'|'speed'|'track'|'bounds'|'plan'>;

// Whitelist fields in both directions. Never serialize a player's notes or history.
export function drills(value:unknown):Drill[]{
  if(!Array.isArray(value))return [];
  const result:Drill[]=[];
  for(const s of value){
    if(!s || typeof s.name!=='string' || !s.name.trim() || !Number.isInteger(s.from) || s.from<1 ||
      !Number.isInteger(s.to) || s.to<s.from || !Number.isFinite(s.speed) || s.speed<0.25 || s.speed>1.5) continue;
    const d:Drill={name:s.name.slice(0,48),from:s.from,to:s.to,speed:s.speed};
    if(Number.isInteger(s.track) && s.track>=0)d.track=s.track;
    if(s.plan && validPlan(s.plan)){
      const {start,target,step,repeats,expand}=s.plan;
      d.plan={start,target,step,repeats,expand};
    }
    if(s.bounds){
      const {start,end}=s.bounds;
      if(Number.isFinite(start)&&start>=0&&Number.isFinite(end)&&end>start)d.bounds={start,end};
    }
    result.push(d);
  }
  return result;
}
