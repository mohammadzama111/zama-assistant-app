/* Zama Assistant: Jarvis tools (reminders, notes, prayer times and Qibla, study, translate, documents, offline commands). All data stays on this device. */
(function(){
  var LS_R='zama-reminders-v1', LS_N='zama-notes-v1';
  function load(k){try{return JSON.parse(localStorage.getItem(k)||'[]')}catch(e){return []}}
  function save(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
  function el(t,a,h){var e=document.createElement(t);if(a)for(var k in a)e.setAttribute(k,a[k]);if(h!=null)e.innerHTML=h;return e}
  function esc(s){var d=document.createElement('div');d.textContent=s;return d.innerHTML}
  function fmt(ts){return new Date(ts).toLocaleString([], {day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}

  /* ---------- reminders ---------- */
  function addReminder(text, at){var r=load(LS_R);r.push({id:Date.now().toString(36)+Math.random().toString(36).slice(2,5),text:text,at:at,done:false});save(LS_R,r);renderR();return r}
  function toast(msg){var t=el('div',{role:'status'},esc(msg));t.style.cssText='position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:99999;background:#4f46e5;color:#fff;padding:12px 18px;border-radius:14px;font-size:14px;box-shadow:0 8px 30px #0006;max-width:90vw';document.body.appendChild(t);setTimeout(function(){t.remove()},9000)}
  function fire(r){
    toast('Reminder: '+r.text);
    try{if('Notification' in window&&Notification.permission==='granted')new Notification('Zama Assistant reminder',{body:r.text,icon:'icons/android-chrome-192x192.png'})}catch(e){}
    try{var c=new (window.AudioContext||window.webkitAudioContext)();var o=c.createOscillator(),g=c.createGain();o.connect(g);g.connect(c.destination);o.frequency.value=880;g.gain.value=.15;o.start();setTimeout(function(){o.stop();c.close()},500)}catch(e){}
    try{if(navigator.vibrate)navigator.vibrate([200,100,200])}catch(e){}
  }
  function tick(){var r=load(LS_R),ch=false,now=Date.now();r.forEach(function(x){if(!x.done&&x.at<=now){x.done=true;ch=true;fire(x)}});if(ch){save(LS_R,r);renderR()}}
  setInterval(tick,5000);
  function parseWhen(t){
    var s=t.toLowerCase(), m;
    m=s.match(/(\d+)\s*(min|minute|minutes|mins|minat)\b/);if(m)return {at:Date.now()+m[1]*60000,rest:s.replace(m[0],'')};
    m=s.match(/(\d+)\s*(hour|hours|hr|hrs|ghante|ghanta|ghnte)\b/);if(m)return {at:Date.now()+m[1]*3600000,rest:s.replace(m[0],'')};
    m=s.match(/(?:at|baje)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)\b/);
    if(m){var h=+m[1],mi=+(m[2]||0);if(m[3]==='pm'&&h<12)h+=12;if(m[3]==='am'&&h===12)h=0;var d=new Date();d.setHours(h,mi,0,0);if(d<=Date.now())d.setDate(d.getDate()+1);return {at:d.getTime(),rest:s.replace(m[0],'')}}
    return null;
  }
  function cleanText(s){return s.replace(/\b(remind me|remind|reminder|yaad dilana|yaad dila do|yaad dilao|yaad karana|baad|baad mein|after|in|to|ko|mujhe|me)\b/g,' ').replace(/\s+/g,' ').trim()}

  /* ---------- offline commands ---------- */
  function local(text){
    var s=text.trim().toLowerCase();
    var rm=text.trim().match(/^(?:remember(?: that)?|yaad rakho|yaad rakhna)\s+(.+)/i);if(rm){var rr=memAdd(rm[1]);if(rr&&/^Saved/.test(rr))logAct('memory','saved: '+rm[1].slice(0,60));return rr}
    var fm=text.trim().match(/^(?:forget|bhool jao|bhool ja)\s+(.+)/i);if(fm){var fr=memForget(fm[1]);logAct('memory',fr);return fr}
    if(/^(what do you remember|my memory|memory list|tumhe kya yaad hai)/.test(s)){var ml=memList();return ml.length?'I remember:\n'+ml.map(function(x,n){return (n+1)+'. '+x.t}).join('\n'):'Memory is empty.'}
    if(/^(time|samay|waqt|abhi kya time|what time)/.test(s)){return 'It is '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'.'}
    if(/^(date|today|aaj ki date|taareekh|tareekh|aaj kya)/.test(s)){return 'Today is '+new Date().toLocaleDateString([], {weekday:'long',day:'numeric',month:'long',year:'numeric'})+'.'}
    var c=s.match(/^(?:calc|calculate|hisab)\s+([0-9+\-*/().%\s^]+)$/);
    if(c){try{var v=Function('"use strict";return ('+c[1].replace(/\^/g,'**')+')')();if(typeof v==='number'&&isFinite(v))return c[1].trim()+' = '+(+v.toFixed(8))}catch(e){}return 'I could not calculate that.'}
    if(/(remind|yaad dila|yaad kara|reminder)/.test(s)){
      var w=parseWhen(s);
      if(!w)return 'Tell me when, for example: "remind me in 10 minutes to pray" or "remind me at 6 pm to call Ammi".';
      var what=cleanText(w.rest)||'Reminder';
      addReminder(what,w.at);
      try{if('Notification' in window&&Notification.permission==='default')Notification.requestPermission()}catch(e){}
      return 'Done. I will remind you "'+what+'" at '+fmt(w.at)+'. Reminders ring only while the app or website is open; keep it open or installed. See all in Jarvis tools.';
    }
    var n=s.match(/^(?:note|notes|yaad rakho|save note)\s*[:\-]?\s*(.+)$/i);
    if(n){var ns=load(LS_N);ns.unshift({id:Date.now().toString(36),text:text.trim().replace(/^[^\s]+(\s+(rakho|note))?\s*[:\-]?\s*/i,''),at:Date.now()});save(LS_N,ns);renderN();return 'Saved to your notes (on this device only).'}

    var PB=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.PhoneBridge;
    var nat=function(fn){return Promise.resolve().then(fn).then(function(r){return r&&r.message?r.message:'Done.'}).catch(function(){return 'That did not work on this phone.'})};
    var appOnly='That works only in the Zama Assistant Android app. Download it from the welcome screen, then try again.';
    if(/^(torch|flashlight|flash light|torch on|torch off|flashlight on|flashlight off|torch jalao|torch band)/.test(s)){var off=/off|band|bujha/.test(s);if(!PB)return appOnly;return nat(function(){return PB.torch({on:!off})})}
    var vm=s.match(/^(?:volume|awaaz)\s*(up|down|mute|max|badhao|kam|full|zyada)$/);
    if(vm){if(!PB)return appOnly;var dm={up:'up',badhao:'up',zyada:'up',down:'down',kam:'down',mute:'mute',max:'max',full:'max'}[vm[1]];return nat(function(){return PB.volume({direction:dm})})}
    var oa=s.match(/^open\s+(.+)$/);
    if(oa&&PB){var nm=oa[1].replace(/\s+app$/,'').trim();return nat(function(){return PB.openApp({name:nm})})}
    var cl=s.match(/^(?:call|dial|phone)\s+([+0-9][0-9 \-]{4,})$/);
    if(cl){if(!PB)return appOnly;return nat(function(){return PB.dial({number:cl[1]})})}
    var sm=s.match(/^(?:sms|message|text)\s+([+0-9][0-9]{5,})\s+(.+)$/);
    if(sm){if(!PB)return appOnly;var body=text.trim().replace(/^\S+\s+\S+\s+/,'');return nat(function(){return PB.smsDraft({number:sm[1],text:body})})}
    var o=s.match(/^open\s+(youtube|whatsapp|maps|gmail|instagram|google)$/);
    if(o){var U={youtube:'https://m.youtube.com',whatsapp:'https://wa.me/',maps:'https://maps.google.com',gmail:'https://mail.google.com',instagram:'https://www.instagram.com',google:'https://www.google.com'};window.open(U[o[1]],'_blank','noopener');return 'Opening '+o[1]+'.'}
    if(/^(namaz|prayer times|namaz timing|azan time)/.test(s)){openSheet('namaz');return 'Opening prayer times in Jarvis tools.'}
    if(/^(voice mode|talk mode|baat karo|voice)$/.test(s)){setTimeout(function(){window.zamaVoiceMode&&window.zamaVoiceMode()},200);return 'Opening voice mode.'}
    if(/^(good morning|morning brief|daily brief|subah ki report|aaj ka brief|my brief)/.test(s))return brief();
    if(/(my calendar|calendar events|mera calendar|aaj ka schedule|my schedule)/.test(s))return gCal();
    if(/(youtube stats|channel stats|youtube subscribers|my subscribers)/.test(s))return gYt();
    if(/^(qibla|kibla)/.test(s)){openSheet('namaz');return 'Opening Qibla in Jarvis tools.'}
    return null;
  }
  window.zamaLocal=function(text){var r=local(text);if(r!==null&&r!==false){logAct('command',text.trim())}return r===null?false:r};

  /* ---------- panel ---------- */
  var dlg=el('dialog',{class:'sheet',id:'jarvis','aria-label':'Jarvis tools'});
  dlg.innerHTML='<button class="close" aria-label="Close">×</button><p class="eyebrow">Zama Assistant</p><h2>Jarvis tools</h2><p class="mini">Everything here runs on your device. Nothing is posted or sent anywhere without your tap.</p>'+
   '<div id="jtabs" style="display:flex;gap:6px;overflow-x:auto;margin:10px 0"></div><div id="jbody"></div>';
  (function(){var st=document.createElement('style');st.textContent='@media(min-width:760px){#jarvis{width:min(760px,92vw)}#jtabs{flex-wrap:wrap!important;overflow:visible!important}}';document.head.appendChild(st)})();
  var tabs=[['remind','Reminders'],['notes','Notes'],['namaz','Prayer & Qibla'],['study','Study'],['translate','Translate'],['docs','Documents'],['brief','Morning brief'],['memory','Memory'],['activity','Activity'],['google','Google']];
  var cur='remind';
  function btnCss(b,on){b.style.cssText='flex:0 0 auto;border:1px solid var(--line);border-radius:20px;padding:9px 14px;background:'+(on?'var(--acc,#4f46e5)':'var(--panel)')+';color:'+(on?'#fff':'inherit')+';font-size:13px;cursor:pointer'}
  function drawTabs(){var t=dlg.querySelector('#jtabs');t.innerHTML='';tabs.forEach(function(x){var b=el('button',{type:'button'},x[1]);btnCss(b,x[0]===cur);b.onclick=function(){cur=x[0];draw()};t.appendChild(b)})}
  function inputCss(i){i.style.cssText='width:100%;box-sizing:border-box;padding:11px 12px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:inherit;font-size:14px;margin:6px 0'}
  function priBtn(t){var b=el('button',{type:'button'},t);b.style.cssText='padding:11px 16px;border-radius:12px;border:0;background:var(--acc,#4f46e5);color:#fff;font-size:14px;cursor:pointer;margin:4px 6px 4px 0';return b}
  function ask(prompt){dlg.close();var i=document.getElementById('in');if(!i)return;i.value=prompt;if(typeof syncInput==='function')syncInput();var s=document.getElementById('send');if(s)s.click();else i.focus()}

  function gTok(){try{return typeof idToken!=='undefined'?idToken:null}catch(e){return null}}
  function gCall(a,extra){var t=gTok();if(!t)return Promise.reject({code:'login'});return fetch('/api/google?a='+a,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign({idToken:t},extra||{}))}).then(function(r){return r.json().then(function(j){if(!r.ok)throw {code:j.error||'fail'};return j})})}
  function gErr(e){var c=e&&e.code;if(c==='login'||c==='owner_only')return 'Sign in as the owner with Google first (Settings).';if(c==='not_connected')return 'Google is not connected yet. Open Jarvis tools, Google tab, Connect.';if(c==='reconnect_needed')return 'Google permission expired (test mode lasts 7 days). Open Jarvis tools, Google tab, Connect again.';return 'Could not read Google right now. Try again.'}
  function fmtEv(e){var d=new Date(e.start);var all=!/T/.test(e.start||'');return d.toLocaleDateString([], {weekday:'short',day:'numeric',month:'short'})+(all?'':' '+d.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}))+' - '+e.title}
  function gCal(){return gCall('data',{what:'calendar'}).then(function(j){return j.events.length?'Next 7 days:\n'+j.events.map(fmtEv).join('\n'):'Nothing on your calendar for the next 7 days.'}).catch(gErr)}
  function gYt(){return gCall('data',{what:'youtube'}).then(function(j){return j.channels.length?j.channels.map(function(c){return c.title+': '+c.subs+' subscribers, '+c.views+' views, '+c.videos+' videos'}).join('\n'):'No YouTube channel found on the connected account.'}).catch(gErr)}
  function drawGoogle(b){var w=el('div');w.appendChild(el('p',{class:'mini'},'Read-only. Connects your Calendar and YouTube stats to this assistant. It can never change or post anything. Owner sign-in required.'));var out=el('p',{class:'mini',style:'white-space:pre-wrap'});
    var c=priBtn('Connect Google'),c2=priBtn('Show my calendar'),c3=priBtn('YouTube stats'),c4=priBtn('Disconnect');
    c.onclick=function(){gCall('start').then(function(j){window.open(j.url,'_blank','noopener')}).catch(function(e){out.textContent=gErr(e)})};
    c2.onclick=function(){out.textContent='Loading...';gCal().then(function(t){out.textContent=t})};
    c3.onclick=function(){out.textContent='Loading...';gYt().then(function(t){out.textContent=t})};
    c4.onclick=function(){gCall('disconnect').then(function(){out.textContent='Disconnected.'}).catch(function(e){out.textContent=gErr(e)})};
    w.append(c,c2,c3,c4,out);b.appendChild(w)}

  /* ---------- morning brief (built from your own data; no AI call, no extra quota) ---------- */
  function briefPrayer(){return new Promise(function(res){if(!navigator.geolocation)return res('Prayer times: location is not available on this device.');
    navigator.geolocation.getCurrentPosition(function(p){var d=new Date(),dd=('0'+d.getDate()).slice(-2)+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+d.getFullYear();
      fetch('https://api.aladhan.com/v1/timings/'+dd+'?latitude='+p.coords.latitude+'&longitude='+p.coords.longitude+'&method=0').then(function(r){return r.json()}).then(function(j){var t=j.data.timings;res('Prayer times: Fajr '+t.Fajr+', Dhuhr '+t.Dhuhr+', Maghrib '+t.Maghrib+'.')}).catch(function(){res('Prayer times: could not load right now.')})},
      function(){res('Prayer times: allow location for this site to see them.')},{timeout:10000,maximumAge:21600000})})}
  function briefRem(){var now=new Date(),end=new Date();end.setHours(23,59,59,999);var r=load(LS_R).filter(function(x){return !x.done&&x.at<=end.getTime()}).sort(function(a,b){return a.at-b.at});
    if(!r.length)return 'Reminders today: none.';return 'Reminders today:\n'+r.map(function(x){return '- '+new Date(x.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+' '+x.text}).join('\n')}
  function briefCal(){if(!gTok())return Promise.resolve('Calendar: sign in as the owner and connect Google to see it here.');
    return gCall('data',{what:'calendar'}).then(function(j){var d=new Date().toDateString();var ev=j.events.filter(function(e){return new Date(e.start).toDateString()===d});return ev.length?'Calendar today:\n'+ev.map(function(e){return '- '+fmtEv(e)}).join('\n'):'Calendar today: nothing scheduled.'}).catch(function(e){return 'Calendar: '+gErr(e)})}
  function brief(){var h=new Date().getHours(),g=h<12?'Good morning':(h<17?'Good afternoon':'Good evening');
    return Promise.all([briefPrayer(),briefCal()]).then(function(a){return g+'. '+new Date().toLocaleDateString([], {weekday:'long',day:'numeric',month:'long'})+'.\n\n'+briefRem()+'\n\n'+a[0]+'\n\n'+a[1]+'\n\nNotes saved: '+load(LS_N).length+'.'})}
  function drawBrief(b){var w=el('div');w.appendChild(el('p',{class:'mini'},'One tap summary of your day: reminders, prayer times (uses your location once) and calendar (owner only, after Connect Google). Built from your own data on this device, so it works without the AI and uses no quota.'));
    var out=el('p',{style:'white-space:pre-wrap;font-size:14px;line-height:1.5'});var go=priBtn('Show my brief'),rd=priBtn('Read aloud');
    go.onclick=function(){out.textContent='Loading...';brief().then(function(t){out.textContent=t})};
    rd.onclick=function(){try{var u=new SpeechSynthesisUtterance(out.textContent.replace(/\s+/g,' '));u.lang='en-IN';speechSynthesis.cancel();speechSynthesis.speak(u)}catch(e){out.textContent+='\n(Voice is not available here.)'}};
    w.append(go,rd,out);b.appendChild(w)}

  /* ---------- approved long-term memory + activity log (all on this device) ---------- */
  var LS_M='zama-memory-v1', LS_L='zama-activity-v1';
  function memList(){return load(LS_M)}
  function memAdd(t){t=t.trim().slice(0,200);if(!t)return null;var m=memList();if(m.length>=40)return 'Memory is full (40 items). Forget something first.';if(m.some(function(x){return x.t.toLowerCase()===t.toLowerCase()}))return 'I already remember that.';m.push({t:t,at:Date.now()});save(LS_M,m);return 'Saved. I will remember: '+t}
  function memForget(q){var m=memList(),n=parseInt(q,10),i=-1;if(n>0&&n<=m.length&&String(n)===q.trim())i=n-1;else{q=q.trim().toLowerCase();i=m.findIndex(function(x){return x.t.toLowerCase().indexOf(q)>=0})}
    if(i<0)return 'I could not find that in memory.';var r=m.splice(i,1)[0];save(LS_M,m);return 'Forgotten: '+r.t}
  window.zamaMemoryText=function(){var m=memList();return m.length?m.map(function(x){return '- '+x.t}).join('\n').slice(0,1500):''};
  function logAct(kind,text){var l=load(LS_L);l.unshift({at:Date.now(),k:kind,t:String(text).slice(0,120)});save(LS_L,l.slice(0,60))}
  window.zamaLog=logAct;
  function drawMemory(b){var w=el('div');w.appendChild(el('p',{class:'mini'},'Things you asked me to remember. Stored only on this device. They are sent with your chat messages to the AI so answers fit you. Delete any item any time. In chat: "remember I study in class 12" or "forget 2".'));
    var i=el('input',{placeholder:'Remember this (e.g. I prefer short answers)'});inputCss(i);var add=priBtn('Save to memory');var list=el('div');
    function paint(){list.innerHTML='';var m=memList();if(!m.length){list.appendChild(el('p',{class:'mini'},'Nothing saved yet.'));return}
      m.forEach(function(x,n){var row=el('div');row.style.cssText='display:flex;gap:8px;align-items:center;border-bottom:1px solid var(--line);padding:9px 2px';var tx=el('span',{},esc(x.t));tx.style.flex='1';var d=el('button',{type:'button','aria-label':'Delete this memory'},'Delete');btnCss(d,false);d.onclick=function(){memForget(String(n+1));logAct('memory','forgot: '+x.t);paint()};row.append(tx,d);list.appendChild(row)})}
    add.onclick=function(){var r=memAdd(i.value);if(r&&/^Saved/.test(r)){logAct('memory','saved: '+i.value.trim().slice(0,60));i.value=''}else if(r)toast(r);paint()};
    w.append(i,add,list);b.appendChild(w);paint()}
  function drawActivity(b){var w=el('div');w.appendChild(el('p',{class:'mini'},'What Jarvis did on this device (last 60 actions). Nothing here is sent anywhere.'));var l=load(LS_L);
    if(!l.length)w.appendChild(el('p',{class:'mini'},'No activity yet.'));
    l.forEach(function(x){var r=el('div');r.style.cssText='border-bottom:1px solid var(--line);padding:8px 2px;font-size:13px';r.innerHTML='<b>'+esc(x.k)+'</b> · <span style="opacity:.7">'+esc(fmt(x.at))+'</span><br>'+esc(x.t);w.appendChild(r)});
    var c=priBtn('Clear log');c.onclick=function(){save(LS_L,[]);draw()};if(l.length)w.appendChild(c);b.appendChild(w)}
  function draw(){drawTabs();var b=dlg.querySelector('#jbody');b.innerHTML='';
    if(cur==='remind'){renderR=function(){drawList()};var f=el('div');var t=inputCss,i1=el('input',{placeholder:'What to remember (e.g. Call Ammi)'}),i2=el('input',{type:'datetime-local'});t(i1);t(i2);var ad=priBtn('Add reminder');
      ad.onclick=function(){if(!i1.value.trim()||!i2.value){toast('Write the reminder and pick a time.');return}var at=new Date(i2.value).getTime();if(at<=Date.now()){toast('Pick a time in the future.');return}addReminder(i1.value.trim(),at);try{if('Notification' in window&&Notification.permission==='default')Notification.requestPermission()}catch(e){}i1.value='';drawList()};
      f.append(i1,i2,ad,el('p',{class:'mini'},'Tip: in chat say "remind me in 10 minutes to pray". Reminders ring while the app or site is open (a website cannot wake a closed phone).'));var l=el('div',{id:'rlist'});f.appendChild(l);b.appendChild(f);drawList()}
    if(cur==='notes'){renderN=function(){drawNotes()};var i=el('textarea',{rows:3,placeholder:'Write a note'});inputCss(i);var a=priBtn('Save note');a.onclick=function(){if(!i.value.trim())return;var ns=load(LS_N);ns.unshift({id:Date.now().toString(36),text:i.value.trim(),at:Date.now()});save(LS_N,ns);i.value='';drawNotes()};b.append(i,a,el('div',{id:'nlist'}));drawNotes()}
    if(cur==='memory'){drawMemory(b)}
    if(cur==='activity'){drawActivity(b)}
    if(cur==='brief'){drawBrief(b)}
    if(cur==='google'){drawGoogle(b)}
    if(cur==='namaz'){drawNamaz(b)}
    if(cur==='study'){var sel=el('select'),sub=['Maths','Science','Physics','Chemistry','Biology','English','Hindi','Urdu','Social Science','Computer'];sel.innerHTML=sub.map(function(x){return '<option>'+x+'</option>'}).join('');inputCss(sel);var cl=el('select');cl.innerHTML=['Class 6','Class 7','Class 8','Class 9','Class 10','Class 11','Class 12'].map(function(x){return '<option'+(x==='Class 10'?' selected':'')+'>'+x+'</option>'}).join('');inputCss(cl);var q=el('textarea',{rows:3,placeholder:'Topic or question'});inputCss(q);var e=priBtn('Explain step by step'),z=priBtn('Make a 5-question quiz');
      e.onclick=function(){if(!q.value.trim())return;ask('Study helper. '+cl.value+' '+sel.value+'. Explain step by step in simple words with one example: '+q.value.trim())};z.onclick=function(){if(!q.value.trim())return;ask('Study helper. Make a 5-question quiz with answers at the end for '+cl.value+' '+sel.value+' on: '+q.value.trim())};b.append(cl,sel,q,e,z)}
    if(cur==='translate'){var tx=el('textarea',{rows:4,placeholder:'Text to translate'});inputCss(tx);var lg=el('select');lg.innerHTML=['English','Hindi','Roman Hindi','Urdu','Arabic'].map(function(x){return '<option>'+x+'</option>'}).join('');inputCss(lg);var g=priBtn('Translate');g.onclick=function(){if(!tx.value.trim())return;ask('Translate to '+lg.value+'. Give only the translation, then one short note if the meaning is tricky:\n'+tx.value.trim())};b.append(tx,lg,g)}
    if(cur==='docs'){var fi=el('input',{type:'file',accept:'.pdf,.txt,.md,.csv,.json,.html,.js,.py,.log'});inputCss(fi);var q2=el('input',{placeholder:'What do you want to know? (leave empty for a summary)'});inputCss(q2);var gg=priBtn('Ask about this file');var info=el('p',{class:'mini'},'PDF and text files (txt, md, csv, json, code). The file is read on your device; only the first part of its text is sent to the AI when you tap the button. Scanned PDFs (pictures of pages) have no text and will not work.');
      gg.onclick=function(){var f=fi.files&&fi.files[0];if(!f){toast('Choose a file first.');return}var go=function(t){t=String(t||'').replace(/\s+/g,' ').trim().slice(0,7000);if(!t){toast('No readable text found in this file.');return}ask('Answer using only this file ('+f.name+'). Question: '+(q2.value.trim()||'Summarise it in simple points')+'\n\nFILE TEXT:\n'+t)};
        if(/\.pdf$/i.test(f.name)||f.type==='application/pdf'){toast('Reading PDF…');pdfText(f).then(go).catch(function(){toast('Could not read this PDF.')});return}
        var rd=new FileReader();rd.onload=function(){go(rd.result)};rd.readAsText(f)};b.append(fi,q2,gg,info)}
  }
  function loadPdfJs(){return new Promise(function(res,rej){if(window.pdfjsLib)return res(window.pdfjsLib);var sc=document.createElement('script');sc.src='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';sc.onload=function(){window.pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';res(window.pdfjsLib)};sc.onerror=rej;document.head.appendChild(sc)})}
  window.zamaPdfText=pdfText;
  function pdfText(f){return loadPdfJs().then(function(lib){return f.arrayBuffer().then(function(buf){return lib.getDocument({data:buf}).promise})}).then(function(doc){var n=Math.min(doc.numPages,25),out=[],p=Promise.resolve();for(var i=1;i<=n;i++)(function(i){p=p.then(function(){return doc.getPage(i).then(function(pg){return pg.getTextContent()}).then(function(c){out.push(c.items.map(function(x){return x.str}).join(' '))})})})(i);return p.then(function(){return out.join('\n')})})}
  var renderR=function(){},renderN=function(){};
  function drawList(){var l=dlg.querySelector('#rlist');if(!l)return;var r=load(LS_R).sort(function(a,b){return a.at-b.at});l.innerHTML=r.length?'':'<p class="mini">No reminders yet.</p>';r.forEach(function(x){var row=el('div');row.style.cssText='display:flex;justify-content:space-between;gap:8px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:6px 0;'+(x.done?'opacity:.55':'');row.innerHTML='<span>'+esc(x.text)+'<br><small class="mini">'+(x.done?'Done · ':'')+fmt(x.at)+'</small></span>';var d=el('button',{type:'button','aria-label':'Delete'},'✕');d.style.cssText='border:0;background:none;color:inherit;font-size:16px;cursor:pointer';d.onclick=function(){save(LS_R,load(LS_R).filter(function(y){return y.id!==x.id}));drawList()};row.appendChild(d);l.appendChild(row)})}
  function drawNotes(){var l=dlg.querySelector('#nlist');if(!l)return;var r=load(LS_N);l.innerHTML=r.length?'':'<p class="mini">No notes yet. In chat say "note: buy milk".</p>';r.forEach(function(x){var row=el('div');row.style.cssText='display:flex;justify-content:space-between;gap:8px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:6px 0';row.innerHTML='<span style="white-space:pre-wrap">'+esc(x.text)+'<br><small class="mini">'+fmt(x.at)+'</small></span>';var d=el('button',{type:'button','aria-label':'Delete'},'✕');d.style.cssText='border:0;background:none;color:inherit;font-size:16px;cursor:pointer';d.onclick=function(){save(LS_N,load(LS_N).filter(function(y){return y.id!==x.id}));drawNotes()};row.appendChild(d);l.appendChild(row)})}
  function qibla(lat,lon){var K={lat:21.4225*Math.PI/180,lon:39.8262*Math.PI/180},p=lat*Math.PI/180,dl=K.lon-lon*Math.PI/180;var y=Math.sin(dl),x=Math.cos(p)*Math.tan(K.lat)-Math.sin(p)*Math.cos(dl);return (Math.atan2(y,x)*180/Math.PI+360)%360}
  function drawNamaz(b){
    var out=el('div',{id:'nz'},'<p class="mini">Tap the button to get prayer times and the Qibla direction for where you are. Your location is used once, stays on this device, and only the coordinates go to the free Aladhan service to get the times. Method: Shia Ithna Ashari (Leva Research Institute, Qum).</p>');
    var g=priBtn('Use my location');b.append(g,out);
    g.onclick=function(){out.innerHTML='<p class="mini">Getting location…</p>';if(!navigator.geolocation){out.innerHTML='<p class="mini">Location is not available on this device.</p>';return}
      navigator.geolocation.getCurrentPosition(function(p){var la=p.coords.latitude,lo=p.coords.longitude,ql=qibla(la,lo);
        var d=new Date(),dd=('0'+d.getDate()).slice(-2)+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+d.getFullYear();
        fetch('https://api.aladhan.com/v1/timings/'+dd+'?latitude='+la+'&longitude='+lo+'&method=0').then(function(r){return r.json()}).then(function(j){var t=j.data.timings,L=[['Fajr',t.Fajr],['Sunrise',t.Sunrise],['Dhuhr',t.Dhuhr],['Sunset',t.Sunset],['Maghrib',t.Maghrib],['Midnight',t.Midnight]];
          out.innerHTML='<div style="margin:10px 0">'+L.map(function(x){return '<div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--line);padding:9px 2px"><span>'+x[0]+'</span><b>'+esc(x[1])+'</b></div>'}).join('')+'</div><p><b>Qibla:</b> '+ql.toFixed(0)+'° from North (clockwise). Hold the phone flat, point the top to North on a compass app, then turn to '+ql.toFixed(0)+'°.</p><div style="width:120px;height:120px;border:2px solid var(--line);border-radius:50%;margin:10px auto;position:relative"><div style="position:absolute;left:50%;top:50%;width:3px;height:52px;background:var(--acc,#4f46e5);transform-origin:50% 0;transform:translate(-50%,0) rotate('+(ql+180)+'deg)"></div><span style="position:absolute;top:2px;left:50%;transform:translateX(-50%);font-size:11px">N</span></div><p class="mini">Times are calculated, so confirm with your local Shia calendar/Marja office for exact practice.</p>'}).catch(function(){out.innerHTML='<p class="mini">Could not load prayer times. Check your internet and try again. Qibla: '+ql.toFixed(0)+'° from North.</p>'})},
        function(){out.innerHTML='<p class="mini">Location was not allowed. Allow location for this site and try again.</p>'},{timeout:15000,maximumAge:600000})}
  }
  function openSheet(tab){if(tab)cur=tab;draw();if(!dlg.open)dlg.showModal()}
  function init(){
    document.body.appendChild(dlg);dlg.querySelector('.close').onclick=function(){dlg.close()};
    var hr=document.querySelector('.header-right');
    if(hr){var b=el('button',{type:'button','aria-label':'Jarvis tools',id:'jarvisBtn'},'Jarvis');b.style.cssText='border:1px solid var(--line);background:var(--panel);color:inherit;border-radius:18px;padding:7px 13px;font-size:13px;cursor:pointer;margin-right:6px';b.onclick=function(){openSheet()};hr.insertBefore(b,hr.firstChild)}
    tick();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();

/* ---------- Jarvis voice mode: talk, it answers aloud, then listens again (free browser speech) ---------- */
(function(){
  var SR=window.SpeechRecognition||window.webkitSpeechRecognition,ss=window.speechSynthesis;function NSR(){return window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.SpeechRecognition}
  var langs=[['HI','hi-IN'],['EN','en-IN'],['UR','ur-PK']];
  function li(){try{var k=localStorage.getItem('zamaVoice');var i=langs.findIndex(function(l){return l[0]===k});return i<0?0:i}catch(e){return 0}}
  var ov,active=false,state='idle',rec=null,waiting=false,lastSeen=null;
  function $(id){return document.getElementById(id)}
  function setState(st,msg){state=st;if(!ov)return;ov.classList.remove('idle','listening','thinking','speaking');ov.classList.add('jv',st);$('jvMsg').textContent=msg||''}
  function build(){
    var st=document.createElement('style');st.textContent='#jvOv{position:fixed;inset:0;z-index:100000;background:radial-gradient(circle at 50% 35%,#1e1b4b,#05050a 70%);color:#fff;display:none;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;font-family:inherit}#jvOv.on{display:flex}.jvOrb{width:170px;height:170px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#a5b4fc,#4f46e5 55%,#1e1b4b);box-shadow:0 0 60px #6366f1aa;margin:20px 0;transition:transform .3s}.jv.listening .jvOrb{animation:jvp 1.1s ease-in-out infinite;box-shadow:0 0 90px #22d3eeaa}.jv.thinking .jvOrb{animation:jvs 1.6s linear infinite;filter:hue-rotate(60deg)}.jv.speaking .jvOrb{animation:jvp .6s ease-in-out infinite;box-shadow:0 0 90px #a78bfaaa}@keyframes jvp{50%{transform:scale(1.12)}}@keyframes jvs{to{filter:hue-rotate(420deg)}}#jvMsg{min-height:48px;max-width:520px;font-size:16px;opacity:.92}#jvYou{min-height:24px;max-width:520px;font-size:14px;opacity:.65;margin-top:8px}.jvB{border:1px solid #ffffff44;background:#ffffff14;color:#fff;border-radius:22px;padding:12px 22px;font-size:15px;margin:6px;cursor:pointer}';document.head.appendChild(st);
    ov=document.createElement('div');ov.id='jvOv';ov.setAttribute('role','dialog');ov.setAttribute('aria-label','Jarvis voice mode');
    ov.innerHTML='<div style="font-size:13px;letter-spacing:3px;opacity:.7">ZAMA ASSISTANT</div><div class="jvOrb" id="jvOrb"></div><div id="jvMsg"></div><div id="jvYou"></div><div><button class="jvB" id="jvTalk" type="button">Tap to talk</button><button class="jvB" id="jvLang" type="button"></button><button class="jvB" id="jvClose" type="button">Close</button></div><p style="font-size:12px;opacity:.55;max-width:420px">Uses your browser speech (free). Audio goes to your browser speech service to become text; Zama Assistant does not record it. Sign in with Google first for AI answers.</p>';
    document.body.appendChild(ov);
    $('jvClose').onclick=close;$('jvTalk').onclick=function(){if(state==='speaking'){ss.cancel();return}if(state==='listening'&&rec){rec.stop();return}listen()};
    $('jvLang').onclick=function(){var i=(li()+1)%langs.length;try{localStorage.setItem('zamaVoice',langs[i][0])}catch(e){};$('jvLang').textContent=langs[i][0]};
    $('jvLang').textContent=langs[li()][0];
  }
  function open(){
    if(!SR&&!NSR()){alert('Voice input is not supported in this browser. Try Chrome on Android or the app.');return}
    if(!ov)build();active=true;ov.classList.add('on');var d=document.getElementById('jarvis');if(d&&d.open)d.close();
    lastSeen=document.querySelector('#chat .msg.bot:last-of-type');setState('idle','Tap to talk, then ask anything.');listen();
  }
  function close(){active=false;waiting=false;try{rec&&rec.abort()}catch(e){}try{ss.cancel()}catch(e){}if(ov)ov.classList.remove('on')}
  function listen(){
    if(!active)return;try{ss.cancel()}catch(e){}
    if(NSR()){nativeListen();return}
    rec=new SR();rec.lang=langs[li()][1];rec.interimResults=true;rec.continuous=false;var got='';
    rec.onstart=function(){setState('listening','Listening…');$('jvYou').textContent=''};
    rec.onresult=function(e){got='';for(var i=0;i<e.results.length;i++)got+=e.results[i][0].transcript;$('jvYou').textContent=got};
    rec.onerror=function(e){if(e.error==='not-allowed'||e.error==='service-not-allowed'){setState('idle','Microphone is blocked. Allow the microphone for this site and tap to talk.');active=true;got='';rec.__blocked=true}};
    rec.onend=function(){if(rec.__blocked||!active)return;got=got.trim();if(!got){setState('idle','I did not hear anything. Tap to talk.');return}
      waiting=true;setState('thinking','Thinking…');var inp=$('in');lastSeen=document.querySelector('#chat .msg.bot:last-of-type');inp.value=got.slice(0,8000);if(typeof syncInput==='function')syncInput();$('send').click()};
    try{rec.start()}catch(e){setState('idle','Tap to talk.')}
  }
  function nativeListen(){
    var P=NSR();setState('listening','Listening…');$('jvYou').textContent='';
    P.requestPermissions().then(function(p){if(p&&p.speechRecognition&&p.speechRecognition!=='granted'){setState('idle','Microphone is blocked. Allow the microphone for Zama Assistant in phone settings, then tap to talk.');return null}
      return P.start({language:langs[li()][1],maxResults:1,prompt:'',partialResults:false,popup:false})}).then(function(r){
      if(r===null||!active)return;var got=(r&&r.matches&&r.matches[0]||'').trim();if(!got){setState('idle','I did not hear anything. Tap to talk.');return}
      $('jvYou').textContent=got;waiting=true;setState('thinking','Thinking…');var inp=$('in');lastSeen=document.querySelector('#chat .msg.bot:last-of-type');inp.value=got.slice(0,8000);if(typeof syncInput==='function')syncInput();$('send').click()
    }).catch(function(){setState('idle','Voice input did not start. Tap to talk.')});
  }
  /* Speaking only. The talk flow above is untouched: same listening, same states, same
     speak-then-listen-again. What changes is the voice: our own TTS returns Charon's audio, and the
     phone's own synthesis stays as the fallback, so this app never goes silent if the endpoint fails
     or the phone is offline. */
  var CHARON_URL='https://jarvis-sigma-lac.vercel.app/api/tts';
  function phoneSpeak(clean){
    /* The phone voice is the fallback only. If Charon's audio is playing it is stopped first. */
    try{if(window.__zaAudio){window.__zaAudio.pause();window.__zaAudio=null}}catch(e){}
    var u=new SpeechSynthesisUtterance(clean),dev=/[\u0900-\u097F]/.test(clean),ur=/[\u0600-\u06FF]/.test(clean);
    u.lang=ur?'ur-PK':(dev?'hi-IN':(li()===1?'en-IN':(li()===0?'hi-IN':'ur-PK')));
    var v=ss.getVoices().find(function(x){return x.lang&&x.lang.replace('_','-').slice(0,2)===u.lang.slice(0,2)});if(v)u.voice=v;
    u.onstart=function(){setState('speaking',clean.length>140?clean.slice(0,140)+'…':clean)};
    u.onend=u.onerror=function(){if(active&&state==='speaking')setTimeout(listen,300)};
    ss.speak(u);
  }
  function speak(t){
    var clean=String(t).replace(/https?:\/\/\S+/g,'').replace(/[*#`>_]/g,'').replace(/\s+/g,' ').trim().slice(0,1200);
    if(!clean){setState('idle','Tap to talk.');return}
    var done=false;
    function fallback(){if(done)return;done=true;phoneSpeak(clean)}
    if(!navigator.onLine){fallback();return}
    var ctl=('AbortController' in window)?new AbortController():null;
    var to=setTimeout(function(){if(ctl)ctl.abort()},6000);
    fetch(CHARON_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:clean}),signal:ctl?ctl.signal:undefined})
      .then(function(r){clearTimeout(to);if(!r.ok)throw new Error('tts '+r.status);return r.blob()})
      .then(function(b){
        if(done)return;
        /* One voice only: any phone speech in flight is cancelled the moment Charon's audio is
           ready, and done is set as soon as play() resolves, so the fallback can never fire on top
           of a voice that is already speaking. */
        try{ss.cancel()}catch(e){}
        var au=new Audio(URL.createObjectURL(b));window.__zaAudio=au;
        au.onplaying=function(){done=true;setState('speaking',clean.length>140?clean.slice(0,140)+'…':clean)};
        au.onended=function(){done=true;if(active&&state==='speaking')setTimeout(listen,300)};
        au.onerror=fallback;
        /* If it never starts, the phone voice takes over rather than leaving the app silent. */
        setTimeout(function(){if(!done)fallback()},3500);
        var pr=au.play();
        if(pr&&pr.then)pr.then(function(){done=true},fallback);
        else done=true;
      })
      .catch(function(){clearTimeout(to);fallback()});
  }
  window.__zaSpeak=speak;   /* test hook: lets the voice be exercised without a microphone */
  var chat=null;
  function watch(){
    chat=$('chat');if(!chat)return;
    new MutationObserver(function(){if(!active||!waiting)return;
      var all=chat.querySelectorAll('.msg.bot'),m=all[all.length-1];if(!m||m===lastSeen||m.querySelector('.typing'))return;
      clearTimeout(watch.t);watch.t=setTimeout(function(){var m2=chat.querySelectorAll('.msg.bot'),x=m2[m2.length-1];if(!x||x.querySelector('.typing')||x===lastSeen)return;waiting=false;lastSeen=x;var c=x.cloneNode(true);c.querySelectorAll('button,.mini,pre').forEach(function(n){n.remove()});speak(c.textContent)},600)
    }).observe(chat,{childList:true,subtree:true,characterData:true});
    // errors: a system message while waiting ends the wait
    new MutationObserver(function(){if(!active||!waiting)return;var s=chat.querySelectorAll('.msg.sys'),l=s[s.length-1];if(l&&l.dataset.jv!=='1'){l.dataset.jv='1';if(/sign in|error|limit|offline|try again/i.test(l.textContent)){waiting=false;setState('idle',l.textContent.slice(0,160))}}}).observe(chat,{childList:true});
  }
  window.zamaVoiceMode=open;
  function init(){
    watch();var hr=document.querySelector('.header-right');
    if(hr){var b=document.createElement('button');b.type='button';b.id='jvBtn';b.setAttribute('aria-label','Voice mode');b.textContent='Talk';b.style.cssText='border:1px solid var(--line);background:var(--panel);color:inherit;border-radius:18px;padding:7px 13px;font-size:13px;cursor:pointer;margin-right:6px';b.onclick=open;hr.insertBefore(b,hr.firstChild)}
    var jb=document.getElementById('jarvisBtn');
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
