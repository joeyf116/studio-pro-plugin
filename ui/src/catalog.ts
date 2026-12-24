import type {Drill} from './drills';
export type Song = {
  id:string; owner_id:string; created_at:string; title:string; artist:string; tuning:string;
  instruments:string; difficulty:string; capo:number; contributor:string; score_name:string;
  audio_ext:string; audio_size:number; audio_offset:number; youtube:string;
  listed:boolean; drills:Drill[];
  points:{s:number;v:number}[];
};

type Entry=Pick<Song,'title'|'artist'|'tuning'|'instruments'|'created_at'|'score_name'|'drills'> &
  Partial<Pick<Song,'contributor'|'difficulty'|'audio_size'|'youtube'|'capo'>>;
export function catalog<T extends Entry>(rows:T[], search:string, filters:Record<string,string>, order:string) {
  const words = search.trim().toLocaleLowerCase().split(/\s+/);
  return rows.filter(row => {
    const text = [row.title,row.artist,row.tuning,row.instruments,row.contributor,row.score_name,...(row.drills||[]).map(d=>d.name)].join(' ').toLocaleLowerCase();
    return (!filters.practice || row.drills?.length) && words.every(w => text.includes(w))
      && (!filters.instrument || row.instruments.split(', ').includes(filters.instrument))
      && (!filters.tuning || row.tuning===filters.tuning)
      && (!filters.level || row.difficulty===filters.level)
      && (!filters.capo || (filters.capo==='With capo')===((row.capo??0)>0))
      && (!filters.media || (filters.media==='YouTube' ? !!row.youtube : (row.audio_size??0)>0));
  }).sort((a,b) => {
    if (order==='Recent') return Date.parse(b.created_at)-Date.parse(a.created_at);
    if (order==='Artist') return a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
    return a.title.localeCompare(b.title);
  });
}

export function timing(value:unknown) {
  if (!Array.isArray(value) || value.length>500 || !value.every(p=>p &&
      Number.isFinite(p.s) && Number.isFinite(p.v) && Math.abs(p.s)<=86400 && Math.abs(p.v)<=86400))
    throw Error('Invalid video timing.');
  const points=value.map(({s,v})=>({s,v}));
  if (JSON.stringify(points).length>16384) throw Error('Too many video timing points.');
  return points;
}
