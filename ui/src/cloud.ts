import {drills,type Drill} from './drills';
import { type Song } from './catalog';
import { db, saveSong, openSong, removeSong } from './cloudStore';
import './cloud.css';

type Source = Pick<Song,'title'|'artist'|'instruments'|'tuning'|'capo'|'score_name'|'youtube'|'points'|'audio_ext'|'audio_offset'> & {localId:string;data:string};
const node=(tag:string,text:string)=>{
  const item=document.createElement(tag);
  item.textContent=text;
  return item;
};
const button=(label:string, action:()=>void)=>{
  const b=document.createElement('button');
  b.type='button';
  b.textContent=label;
  b.onclick=action;
  return b;
};
const levels=['Unrated','Easy','Intermediate','Advanced'];

export class CloudLibrary {
  private root=document.createElement('dialog');
  private body=document.createElement('section');
  private message=node('p','');
  private busy=false;
  rows:Song[]=[];
  userId='';
  changed=()=>{};
  private publishing=false;
  private transfer?:{data:string; passages:Drill[]};
  consume(data?:string){
    const transfer=this.transfer;
    this.transfer=undefined;
    return transfer && transfer.data===data ? transfer.passages : [];
  }
  close(){this.root.close();}
  private find<T extends HTMLElement=HTMLElement>(selector:string){return this.root.querySelector<T>(selector)!;}
  private status=(text:string)=>{this.message.textContent=text;};

  constructor(private source:()=>Source|null,private validate:(data:Uint8Array)=>boolean){
    this.root.id='cloud-library';
    this.root.setAttribute('aria-label','Cloud library');
    this.root.innerHTML='<header><h2>Cloud library</h2><button type="button">Back to library</button></header>';
    this.message.setAttribute('role','status');
    this.root.append(this.body,this.message);
    document.body.append(this.root);
    this.find('header button').onclick=()=>this.root.close();
    this.root.oncancel=e=>{if(this.busy)e.preventDefault();};
    this.root.onclose=()=>{this.body.replaceChildren();this.publishing=false;};
  }

  private async run(task:()=>Promise<void>){
    if(this.busy)return;
    this.busy=true;
    this.body.inert=true;
    this.find<HTMLButtonElement>('header button').disabled=true;
    this.status('');
    try{await task();}
    catch(e){
      this.status((e as Error)?.message || 'Could not connect. Check your connection and try again.');
    }finally{
      this.busy=false;
      this.body.inert=false;
      this.find<HTMLButtonElement>('header button').disabled=false;
    }
  }

  open(publish=false){
    this.publishing=publish;
    this.root.showModal();
    void this.run(async()=>{
      const {data}=await db.auth.getSession();
      if(data.session) this.account(data.session.user);
      else this.auth();
    });
  }

  private auth(register=false){
    this.status('');
    this.body.innerHTML=`<form class="account">
      <h3>${register?'Create your profile':'Sign in to your library'}</h3>
      <p>Everyone signed in can open published tabs and practices. Local files stay on this device until published.</p>
      ${register?'<label>Display name<input name="display" autocomplete="nickname" maxlength="60" required></label>':''}
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Password<input name="password" type="password" autocomplete="${register?'new-password':'current-password'}" minlength="${register?8:1}" required placeholder="${register?'At least 8 characters':''}"></label>
      <button class="primary">${register?'Create account':'Sign in'}</button>
    </form>`;
    const form=this.find<HTMLFormElement>('form');
    form.append(button(register?'Already registered? Sign in':'New here? Create account',()=>this.auth(!register)));
    if(!register){
      form.append(button('Enter verification code',()=>this.verify(this.find<HTMLInputElement>('[name=email]').value,false)),
        button('Forgot password?',()=>this.run(async()=>{
          const email=this.find<HTMLInputElement>('[name=email]');
          if(!email.reportValidity())return;
          const result=await db.auth.resetPasswordForEmail(email.value.trim());
          if(result.error)throw result.error;
          this.verify(email.value.trim(),true);
        })));
    }
    form.onsubmit=e=>{
      e.preventDefault();
      const fields=new FormData(form);
      const credentials={email:String(fields.get('email')).trim(),password:String(fields.get('password'))};
      void this.run(async()=>{
        if(register){
          const name=String(fields.get('display')).trim();
          if(!name)throw Error('Enter a display name.');
          const {error,data}=await db.auth.signUp({...credentials,options:{data:{display_name:name}}});
          if(error)throw error;
          if(!data.session){
            return this.verify(credentials.email,false);
          }
        }else{
          const {error}=await db.auth.signInWithPassword(credentials);
          if(error)throw error;
        }
        await this.refresh();
      });
    };
  }

  private verify(email:string,recovery:boolean){
    this.status('');
    this.body.innerHTML=`<form class="account">
      <h3>${recovery?'Reset password':'Verify your email'}</h3>
      <p>Enter the code from your StudioProTab email.</p>
      <label>Email<input name="email" required type="email" autocomplete="email"></label>
      <label>Verification code<input name="code" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}"></label>
      ${recovery?'<label>New password<input type="password" name="password" required minlength="8" autocomplete="new-password"></label>':''}
      <button class="primary">${recovery?'Update password':'Verify and sign in'}</button></form>`;
    const form=this.find<HTMLFormElement>('form');
    const address=this.find<HTMLInputElement>('[name=email]');
    address.value=email;
    if(!recovery)form.append(button('Resend code',()=>this.run(async()=>{
      if(!address.reportValidity())return;
      const {error}=await db.auth.resend({type:'signup',email:address.value.trim()});
      if(error)throw error;
      this.status('Check your email for a new code.');
    })));
    form.append(button('Back to sign in',()=>this.auth()));
    form.onsubmit=e=>{
      e.preventDefault();
      const fields=new FormData(form);
      void this.run(async()=>{
        const {error}=await db.auth.verifyOtp({email:address.value.trim(),token:String(fields.get('code')),type:recovery?'recovery':'signup'});
        if(error)throw error;
        if(recovery){
          const result=await db.auth.updateUser({password:String(fields.get('password'))});
          if(result.error){
            await db.auth.signOut({scope:'local'});
            throw result.error;
          }
        }
        await this.refresh();
      });
    };
  }

  private account(user:{id:string;email?:string;user_metadata:Record<string,unknown>}){
    if(this.publishing){
      this.publishing=false;
      return this.accountForPublish(user);
    }
    this.body.replaceChildren(node('strong',String(user.user_metadata.display_name||user.email)),
      button('Refresh library',()=>this.run(()=>this.refresh())),
      button('Sign out',()=>this.run(async()=>{
        const {error}=await db.auth.signOut({scope:'local'});
        if(error)throw error;
        this.userId='';
        this.rows=[];
        this.changed();
        this.close();
      })));
  }

  reload(){
    if(this.userId&&!this.busy){
      this.root.showModal();
      void this.run(()=>this.refresh());
    }
  }

  private async refresh(){
    const {data:{session}}=await db.auth.getSession();
    if(!session){
      this.userId='';
      this.rows=[];
      this.changed();
      return this.auth();
    }
    this.body.replaceChildren();
    this.status('Loading library…');
    const rows:Song[]=[];
    for(let start=0;;start+=250){
      const {data,error}=await db.from('practice_songs').select('*').eq('listed',true)
        .order('created_at',{ascending:false}).order('id').range(start,start+249);
      if(error){
        this.body.append(button('Retry',()=>this.run(()=>this.refresh())));
        throw error;
      }
      rows.push(...data.map(s=>({...s,drills:drills(s.drills)})));
      if(data.length<250)break;
    }
    this.rows=rows;
    this.userId=session.user.id;
    this.changed();
    if(this.publishing){
      this.publishing=false;
      this.accountForPublish(session.user);
    }else this.close();
  }

  private accountForPublish(user:{id:string;user_metadata:Record<string,unknown>}){
    const source=this.source();
    if(!source)throw Error('Open a tab first.');
    this.saveForm(source,user);
  }

  download(song:Song){
    this.root.showModal();
    void this.run(async()=>{
      await openSong(song,this.validate,this.status,()=>this.confirm(
        'Replace the local session, video and backing settings for this score? Saved passages and notes will be kept.',
        'Replace local session'),data=>{this.transfer=data?{data,passages:song.drills}:undefined;});
      this.close();
    });
  }

  remove(song:Song){
    if(song.owner_id!==this.userId)return;
    void this.run(async()=>{
      if(!await this.confirm('Remove this publication for everyone? Downloaded copies will stay on their devices.','Remove publication'))return;
      this.root.showModal();
      await removeSong(song);
      await this.refresh();
    });
  }

  private confirm(question:string,action:string){
    return new Promise<boolean>(resolve=>{
      const modal=document.createElement('dialog');
      modal.className='cloud-confirm';
      modal.append(node('p',question),button('Cancel',()=>modal.close()),button(action,()=>modal.close('yes')));
      document.body.append(modal);
      modal.onclose=()=>{modal.remove();resolve(modal.returnValue==='yes');};
      modal.showModal();
    });
  }

  private saveForm(source:Source,user:{id:string;user_metadata:Record<string,unknown>}){
    this.body.innerHTML=`<form class="account">
      <h3>Publish to library</h3><p></p><p>Everyone signed in can download this tab, its saved passages and selected media. Only publish material you can share. Notes and progress stay private.</p>
      <label>Title<input required maxlength="160" name="title"></label>
      <label>Artist<input maxlength="160" name="artist"></label>
      <label>Difficulty<select></select></label>
      <label><input type="checkbox" name="backing" checked> Include backing recording</label>
      <label><input type="checkbox" name="video" checked> Include YouTube link and timing</label>
      <button class="primary">Publish for everyone</button></form>`;
    this.status('');
    const form=this.find<HTMLFormElement>('form');
    const passages=drills(JSON.parse(localStorage.getItem('spt.trainer.'+source.localId)||'{}')?.sections);
    this.find('form p').textContent=[source.score_name,source.instruments,...passages.map(p=>p.name)].join(' · ');
    this.find<HTMLInputElement>('[name=title]').value=source.title.slice(0,160);
    this.find<HTMLInputElement>('[name=artist]').value=source.artist.slice(0,160);
    this.find('[name=backing]').parentElement!.hidden=!source.audio_ext;
    this.find('[name=video]').parentElement!.hidden=!source.youtube;
    for(const level of levels)this.find<HTMLSelectElement>('form select').add(new Option(level,level));
    form.append(button('Cancel',()=>this.close()));
    form.onsubmit=e=>{
      e.preventDefault();
      const fields=new FormData(form);
      const difficulty=this.find<HTMLSelectElement>('form select').value;
      void this.run(async()=>{
        const {data,localId,...song}=source;
        if(!fields.has('backing'))song.audio_ext='';
        if(!song.audio_ext)song.audio_offset=0;
        if(!fields.has('video')){song.youtube='';song.points=[];}
        const title=String(fields.get('title')).trim();
        if(!title)throw Error('Enter a title.');
        await saveSong({...song,listed:true,drills:passages,title,artist:String(fields.get('artist')).trim(),difficulty,
          id:crypto.randomUUID(),owner_id:user.id,audio_size:0,
          contributor:String(user.user_metadata.display_name || 'Player').slice(0,60)},localId,data,this.status);
        await this.refresh();
      });
    };
  }

}
