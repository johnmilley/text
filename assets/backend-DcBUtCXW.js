var Kt=Object.defineProperty;var Yt=(t,e,n)=>e in t?Kt(t,e,{enumerable:!0,configurable:!0,writable:!0,value:n}):t[e]=n;var k=(t,e,n)=>Yt(t,typeof e!="symbol"?e+"":e,n);import{F as en,U as tn}from"./index-yeFG4FES.js";import{x as _s}from"./index-yeFG4FES.js";import{listFolderContinue as nn,DropboxError as W,listFolderFull as rn,upload as D,download as Y,rpc as P,hasTag as le,getMetadata as sn,mtimeOf as z,getMetadataOrNull as he}from"./client-CT2GN_XT.js";const on="text-dropbox",I="files",Be="kv";let Ge=null;function Me(){return Ge??(Ge=new Promise(t=>{try{const e=indexedDB.open(on,1);e.onupgradeneeded=()=>{e.result.createObjectStore(I,{keyPath:"pathLower"}),e.result.createObjectStore(Be)},e.onsuccess=()=>t(e.result),e.onerror=()=>t(null)}catch{t(null)}})),Ge}async function ge(t,e,n){const r=await Me();r&&await new Promise(s=>{try{const o=r.transaction(t,e);n(o.objectStore(t)),o.oncomplete=()=>s(),o.onerror=()=>s(),o.onabort=()=>s()}catch{s()}})}async function an(){const t=await Me();return t?new Promise(e=>{try{const n=t.transaction(I,"readonly").objectStore(I).getAll();n.onsuccess=()=>e(n.result),n.onerror=()=>e([])}catch{e([])}}):[]}const ln=t=>ge(I,"readwrite",e=>e.put(t)),kt=t=>ge(I,"readwrite",e=>e.delete(t)),cn=t=>ge(I,"readwrite",e=>{e.delete(t),e.delete(IDBKeyRange.bound(`${t}/`,`${t}/￿`))});async function bt(t,e){const n=await Me();return n?new Promise(r=>{try{const s=n.transaction(t,"readonly").objectStore(t).get(e);s.onsuccess=()=>r(s.result??null),s.onerror=()=>r(null)}catch{r(null)}}):null}const hn=t=>bt(I,t),un=t=>bt(Be,`tree:${t}`),fn=(t,e)=>ge(Be,"readwrite",n=>n.put(e,`tree:${t}`)),q=new Map;let ke=()=>{},Te=()=>{};function pn(t,e){ke=t,Te=e}const G=t=>t.slice(0,t.lastIndexOf("/"));function mt(t,e){if(!e.path_lower.startsWith(t.prefix))return!1;const n=e.path_lower.slice(t.prefix.length).split("/"),r=n.pop();return!n.some(s=>s.startsWith("."))&&(!r.startsWith(".")||r===".corkboard")}const wt=t=>{const{name:e,path_display:n,path_lower:r}=t;if(t[".tag"]==="folder")return{".tag":"folder",name:e,path_display:n,path_lower:r};const{rev:s,size:o,server_modified:l}=t;return{".tag":"file",name:e,path_display:n,path_lower:r,rev:s,size:o,server_modified:l}};function be(t){const e=t.toLowerCase();let n=q.get(e);if(!n){const r={root:t,prefix:`${e}/`,rows:new Map,cursor:null,loaded:Promise.resolve(),syncing:null,syncedAt:0};r.loaded=un(e).then(s=>{if(s){r.cursor=s.cursor;for(const o of s.rows)r.rows.has(o.path_lower)||(r.rows.set(o.path_lower,o),o[".tag"]==="file"&&ke(o))}}),q.set(e,n=r)}return n}const Re=t=>[...q.values()].find(e=>t.startsWith(e.prefix)),dn=()=>Promise.all([...q.values()].map(t=>t.loaded));function Pe(t){window.clearTimeout(t.saveTimer),t.saveTimer=window.setTimeout(()=>{t.cursor&&fn(t.root.toLowerCase(),{cursor:t.cursor,rows:[...t.rows.values()]})},300)}let xt=0;const yt=new Map,me=t=>void yt.set(t,++xt);function Qe(t,e){for(let n=t;n;n=G(n))if((yt.get(n)??0)>e)return!0;return!1}function ee(t){me(t.path_lower);for(const e of q.values()){if(!mt(e,t))continue;e.rows.set(t.path_lower,wt(t));let n=G(t.path_lower),r=G(t.path_display);for(;n.startsWith(e.prefix)&&!e.rows.has(n);){const s=r.slice(r.lastIndexOf("/")+1);e.rows.set(n,{".tag":"folder",name:s,path_display:r,path_lower:n}),n=G(n),r=G(r)}Pe(e)}}function _t(t,e){const n=[],r=`${e}/`;for(const[s,o]of t.rows)s!==e&&!s.startsWith(r)||(t.rows.delete(s),o[".tag"]==="file"&&n.push(o));return n}function vt(t){me(t);for(const e of q.values())(_t(e,t).length||e.cursor)&&Pe(e)}function gn(t,e){const n=[];for(const r of q.values())for(const[s,o]of r.rows)s.startsWith(`${t}/`)&&n.push(o);vt(t),ee(e);for(const r of n){const s={...r,path_lower:e.path_lower+r.path_lower.slice(t.length),path_display:e.path_display+r.path_display.slice(t.length)};ee(s),s[".tag"]==="file"&&ke(s)}}const kn=2e3;function bn(t){if(t.syncing)return t.syncing;if(t.cursor&&Date.now()-t.syncedAt<kn)return Promise.resolve([]);const e=t.loaded.then(()=>mn(t)).finally(()=>{t.syncing=null});return t.syncing=e}async function mn(t){const e=xt;let n=null,r="";if(t.cursor)try{({entries:n,cursor:r}=await nn(t.cursor))}catch(o){if(!(o instanceof W)||o.status!==409&&o.status!==400)throw o}const s=[];if(!n){const o=await rn(t.root,!0);({entries:n,cursor:r}=o);const l=new Set(o.entries.map(i=>i.path_lower));for(const[i,a]of[...t.rows])l.has(i)||Qe(i,e)||(t.rows.delete(i),a[".tag"]==="file"&&(s.push(a.path_display),Te(i)))}for(const o of n){if(Qe(o.path_lower,e))continue;if(o[".tag"]==="deleted"){for(const a of _t(t,o.path_lower))s.push(a.path_display),Te(a.path_lower);continue}if(!mt(t,o))continue;const l=t.rows.get(o.path_lower),i=wt(o);t.rows.set(o.path_lower,i),i[".tag"]==="file"?(ke(i),((l==null?void 0:l[".tag"])!=="file"||l.rev!==i.rev)&&s.push(i.path_display)):l||s.push(i.path_display)}return t.cursor=r,t.syncedAt=Date.now(),Pe(t),s}const St="text-media-v1",wn=150,xn=25*1024*1024,$t=t=>new URL(`media/${t}`,location.href).href;async function yn(t){try{const e=await(await caches.open(St)).match($t(t));return e?await e.arrayBuffer():null}catch{return null}}async function Tt(t,e){if(!(e.byteLength>xn))try{const n=await caches.open(St);await n.put($t(t),new Response(e));const r=await n.keys();for(const s of r.slice(0,Math.max(0,r.length-wn)))await n.delete(s)}catch{}}const B=new Map,Rt=()=>B.values(),ce=t=>B.get(t);let _n=null;const vn=()=>_n??(_n=new Promise(t=>{try{const e=indexedDB.open("text-dropbox-outbox",1);e.onupgradeneeded=()=>e.result.createObjectStore("uploads",{keyPath:"path"}),e.onsuccess=()=>t(e.result),e.onerror=()=>t(null)}catch{t(null)}}));async function De(t,e){const n=await vn();return n?new Promise(r=>{try{const s=n.transaction("uploads",t),o=e(s.objectStore("uploads"));s.oncomplete=()=>r(o.result),s.onerror=s.onabort=()=>r(null)}catch{r(null)}}):null}let Sn=null;const Fe=()=>Sn??(Sn=De("readonly",t=>t.getAll()).then(t=>{for(const e of t??[]){const n=e.path.toLowerCase();B.has(n)||B.set(n,e)}}));async function $n(t,e){const n={path:t,bytes:e,added:Date.now()};B.set(t.toLowerCase(),n),await De("readwrite",r=>r.put(n))}async function Ct(t){const e=B.get(t);e&&(B.delete(t),await De("readwrite",n=>n.delete(e.path)))}let Xe=null,Ke;function Lt(t,e){return Xe??(Xe=(async()=>{await Fe();const n=new Set;for(;;){const r=[...B].find(([l])=>!n.has(l));if(!r)return;const[s,o]=r;n.add(s);try{const l=await D(o.path,o.bytes,"add",!0);await Tt(l.rev,o.bytes),t(l),await Ct(s)}catch(l){if(l instanceof W&&l.status<500&&l.status!==429){e(o.path,l.message);continue}window.clearTimeout(Ke),Ke=window.setTimeout(()=>void Lt(t,e),2e4);return}}})().finally(()=>{Xe=null}))}const Ie={encoding:"UTF-8",eol:"LF"};function Tn(t){const[e,n,r]=t;if(e===239&&n===187&&r===191)return"UTF-8 BOM";if(e===255&&n===254)return"UTF-16LE";if(e===254&&n===255)return"UTF-16BE";try{return new TextDecoder("utf-8",{fatal:!0}).decode(t),"UTF-8"}catch{return"windows-1252"}}function Ce(t,e){const n=new Uint8Array(t),r=e??Tn(n);let s;try{s=new TextDecoder(r.replace(" BOM",""),{fatal:!0}).decode(n)}catch{throw new Error(`this file is not valid ${r} text`)}const o=s.split(`\r
`).length-1,l=s.split(`
`).length-1-o,i=s.split("\r").length-1-o,a=o>l&&o>=i?"CRLF":i>l?"CR":"LF";return{text:s.replace(/\r\n?/g,`
`),format:{encoding:r,eol:a}}}function Ye(t,e){const n=e.eol==="LF"?t:t.replace(/\n/g,e.eol==="CRLF"?`\r
`:"\r"),{encoding:r}=e;if(r.startsWith("UTF-8"))return new TextEncoder().encode((r.endsWith("BOM")?"\uFEFF":"")+n);if(r.startsWith("UTF-16")){const i=new DataView(new ArrayBuffer(2*(n.length+1))),a=r==="UTF-16LE";i.setUint16(0,65279,a);for(let h=0;h<n.length;h++)i.setUint16(2*h+2,n.charCodeAt(h),a);return new Uint8Array(i.buffer)}const s=new TextDecoder(r),o=new Map;for(let i=0;i<256;i++)o.set(s.decode(new Uint8Array([i])),i);const l=new Uint8Array(n.length);for(let i=0;i<n.length;i++){const a=o.get(n[i]);if(a===void 0)return null;l[i]=a}return l}const zt="text.config",Rn=()=>({quick_switch:"ctrl+p",new_note:"ctrl+n",daily_note:"ctrl+shift+d",open_folder:"ctrl+o",switch_folder:"ctrl+shift+o",search:"ctrl+shift+f",backlinks:"ctrl+shift+b",theme:"ctrl+shift+t",editor_font:"ctrl+shift+e",share:"ctrl+shift+s",config:"ctrl+,",shortcuts:"ctrl+/",toggle_sidebar:"ctrl+\\",new_tab:"ctrl+t",close_tab:"ctrl+w",next_tab:"ctrl+tab",prev_tab:"ctrl+shift+tab",new_window:"ctrl+shift+n",split:"ctrl+shift+\\",preview:"ctrl+shift+m",focus_tree:"ctrl+e",calendar:"ctrl+shift+c",writing_mode:"alt+z"}),Cn=()=>({theme:"text-dark",font_size:15,ui_font_size:13,editor_font:"",editor_margin:24,line_width:80,line_numbers:!1,highlight_line:!0,vim_mode:!1,single_line_breaks:!1,root:null,recent_roots:[],pinned_roots:[],daily_dir:"daily",image_dir:"",sidebar_width:240,sidebar_right:!1,writing_sidebar:!1,writing_typewriter:!1,typewriter_anchor:"top",spellcheck:!1,live_preview:!0,status_bar:!1,preview_replaces_editor:!1,show_extensions:!0,button_scale:2,button_names:!0,format_toolbar:!1,terminal:"",paper:"",toolbar_capture:!0,toolbar_calendar:!0,toolbar_corkboard:!0,toolbar_scratchpad:!0,toolbar_terminal:!1,toolbar_preview:!0,toolbar_order:["loose-note","editview","capture","calendar","corkboard","scratchpad","terminal","writing","settings"],keys:Rn()});function Ln(){var e,n;const t=Cn();try{const r=localStorage.getItem(zt);if(!r)return t;const s=JSON.parse(r);for(const o of["sidebar","typewriter"]){const l=s[`zen_${o}`];typeof l=="boolean"&&(s[e=`writing_${o}`]??(s[e]=l)),delete s[`zen_${o}`]}return(n=s.keys)!=null&&n.zen&&(s.keys.writing_mode=s.keys.zen,delete s.keys.zen),{...t,...s,keys:{...t.keys,...s.keys??{}}}}catch{return t}}function zn(t){localStorage.setItem(zt,JSON.stringify(t))}const An=new RegExp("(?:^|[\\s([{])#([\\p{L}\\p{N}/_-]*\\p{L}[\\p{L}\\p{N}/_-]*)","gu"),En=/^\s*(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s+(.*)$/;function Bn(t){var i;const e={},n=[],r=[],s=t.split(`
`);let o=0;if(((i=s[0])==null?void 0:i.trim())==="---")for(o=1;o<s.length;o++){const a=s[o].trim();if(a==="---"||a==="..."){o++;break}const h=a.indexOf(":");if(h<0)continue;const c=a.slice(0,h).trim().toLowerCase(),u=a.slice(h+1).trim().replace(/^["']|["']$/g,"");if(!(!c||c.includes(" "))){if(c==="tags")for(const p of u.split(/[, ]/)){const m=p.trim().replace(/^#/,"").toLowerCase();m&&!n.includes(m)&&n.push(m)}e[c]=u}}let l=null;for(;o<s.length;o++){const a=s[o],h=a.trimStart();if(l){h.startsWith(l)&&(l=null);continue}if(h.startsWith("```")||h.startsWith("~~~")){l=h.slice(0,3);continue}for(const u of a.matchAll(An)){const p=u[1].toLowerCase();n.includes(p)||n.push(p)}const c=En.exec(a);c&&r.push({text:c[2].trim(),done:c[1]!==" ",line:o+1})}return{fields:e,tags:n,tasks:r}}const Mn=t=>/\.(md|markdown|mdown)$/i.test(t);function qe(){return{async:!1,breaks:!1,extensions:null,gfm:!0,hooks:null,pedantic:!1,renderer:null,silent:!1,tokenizer:null,walkTokens:null}}var O=qe();function At(t){O=t}var F={exec:()=>null};function N(t){let e=[];return n=>{let r=Math.max(0,Math.min(3,n-1)),s=e[r];return s||(s=t(r),e[r]=s),s}}function g(t,e=""){let n=typeof t=="string"?t:t.source,r={replace:(s,o)=>{let l=typeof o=="string"?o:o.source;return l=l.replace(y.caret,"$1"),n=n.replace(s,l),r},getRegex:()=>new RegExp(n,e)};return r}var Pn=((t="")=>{try{return!!new RegExp("(?<=1)(?<!1)"+t)}catch{return!1}})(),y={codeRemoveIndent:/^(?: {1,4}| {0,3}\t)/gm,outputLinkReplace:/\\([\[\]])/g,indentCodeCompensation:/^(\s+)(?:```)/,beginningSpace:/^\s+/,endingHash:/#$/,startingSpaceChar:/^ /,endingSpaceChar:/ $/,nonSpaceChar:/[^ ]/,newLineCharGlobal:/\n/g,tabCharGlobal:/\t/g,multipleSpaceGlobal:/\s+/g,blankLine:/^[ \t]*$/,doubleBlankLine:/\n[ \t]*\n[ \t]*$/,blockquoteStart:/^ {0,3}>/,blockquoteSetextReplace:/\n {0,3}((?:=+|-+) *)(?=\n|$)/g,blockquoteSetextReplace2:/^ {0,3}>[ \t]?/gm,listReplaceNesting:/^ {1,4}(?=( {4})*[^ ])/g,listIsTask:/^\[[ xX]\] +\S/,listReplaceTask:/^\[[ xX]\] +/,listTaskCheckbox:/\[[ xX]\]/,anyLine:/\n.*\n/,hrefBrackets:/^<(.*)>$/,tableDelimiter:/[:|]/,tableAlignChars:/^\||\| *$/g,tableRowBlankLine:/\n[ \t]*$/,tableAlignRight:/^ *-+: *$/,tableAlignCenter:/^ *:-+: *$/,tableAlignLeft:/^ *:-+ *$/,startATag:/^<a /i,endATag:/^<\/a>/i,startPreScriptTag:/^<(pre|code|kbd|script)(\s|>)/i,endPreScriptTag:/^<\/(pre|code|kbd|script)(\s|>)/i,startAngleBracket:/^</,endAngleBracket:/>$/,pedanticHrefTitle:/^([^'"]*[^\s])\s+(['"])(.*)\2/,unicodeAlphaNumeric:/[\p{L}\p{N}]/u,escapeTest:/[&<>"']/,escapeReplace:/[&<>"']/g,escapeTestNoEncode:/[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/,escapeReplaceNoEncode:/[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,caret:/(^|[^\[])\^/g,percentDecode:/%25/g,findPipe:/\|/g,splitPipe:/ \|/,slashPipe:/\\\|/g,carriageReturn:/\r\n|\r/g,spaceLine:/^ +$/gm,notSpaceStart:/^\S*/,endingNewline:/\n$/,listItemRegex:t=>new RegExp(`^( {0,3}${t})((?:[	 ][^\\n]*)?(?:\\n|$))`),nextBulletRegex:N(t=>new RegExp(`^ {0,${t}}(?:[*+-]|\\d{1,9}[.)])((?:[ 	][^\\n]*)?(?:\\n|$))`)),hrRegex:N(t=>new RegExp(`^ {0,${t}}((?:- *){3,}|(?:_ *){3,}|(?:\\* *){3,})(?:\\n+|$)`)),fencesBeginRegex:N(t=>new RegExp(`^ {0,${t}}(?:\`\`\`|~~~)`)),headingBeginRegex:N(t=>new RegExp(`^ {0,${t}}#`)),htmlBeginRegex:N(t=>new RegExp(`^ {0,${t}}<(?:[a-z].*>|!--)`,"i")),blockquoteBeginRegex:N(t=>new RegExp(`^ {0,${t}}>`))},Dn=/^(?:[ \t]*(?:\n|$))+/,Fn=/^((?: {4}| {0,3}\t)[^\n]+(?:\n(?:[ \t]*(?:\n|$))*)?)+/,In=/^ {0,3}(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})([^\n]*)(?:\n|$)(?:|([\s\S]*?)(?:\n|$))(?: {0,3}\1[~`]* *(?=\n|$)|$)/,re=/^ {0,3}((?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/,qn=/^ {0,3}(#{1,6})(?=\s|$)(.*)(?:\n+|$)/,je=/ {0,3}(?:[*+-]|\d{1,9}[.)])/,Et=/^(?!bull |blockCode|fences|blockquote|heading|html|table)((?:.|\n(?!\s*?\n|bull |blockCode|fences|blockquote|heading|html|table))+?)\n {0,3}(=+|-+) *(?:\n+|$)/,Bt=g(Et).replace(/bull/g,je).replace(/blockCode/g,/(?: {4}| {0,3}\t)/).replace(/fences/g,/ {0,3}(?:`{3,}|~{3,})/).replace(/blockquote/g,/ {0,3}>/).replace(/heading/g,/ {0,3}#{1,6}/).replace(/html/g,/ {0,3}<[^\n>]+>\n/).replace(/\|table/g,"").getRegex(),jn=g(Et).replace(/bull/g,je).replace(/blockCode/g,/(?: {4}| {0,3}\t)/).replace(/fences/g,/ {0,3}(?:`{3,}|~{3,})/).replace(/blockquote/g,/ {0,3}>/).replace(/heading/g,/ {0,3}#{1,6}/).replace(/html/g,/ {0,3}<[^\n>]+>\n/).replace(/table/g,/ {0,3}\|?(?:[:\- ]*\|)+[\:\- ]*\n/).getRegex(),Oe=/^([^\n]+(?:\n(?!hr|heading|lheading|blockquote|fences|list|html|table| +\n)[^\n]+)*)/,On=/^[^\n]+/,Ne=/(?!\s*\])(?:\\[\s\S]|[^\[\]\\])+/,Nn=g(/^ {0,3}\[(label)\]: *(?:\n[ \t]*)?([^<\s][^\s]*|<.*?>)(?:(?: +(?:\n[ \t]*)?| *\n[ \t]*)(title))? *(?:\n+|$)/).replace("label",Ne).replace("title",/(?:"(?:\\"?|[^"\\])*"|'[^'\n]*(?:\n[^'\n]+)*\n?'|\([^()]*\))/).getRegex(),Wn=g(/^(bull)([ \t][^\n]*?)?(?:\n|$)/).replace(/bull/g,je).getRegex(),we="address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul",We=/<!--(?:-?>|[\s\S]*?(?:-->|$))/,Un=g("^ {0,3}(?:<(script|pre|style|textarea)[\\s>][\\s\\S]*?(?:</\\1>[^\\n]*\\n+|$)|comment[^\\n]*(\\n+|$)|<\\?[\\s\\S]*?(?:\\?>\\n*|$)|<![A-Z][\\s\\S]*?(?:>\\n*|$)|<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>\\n*|$)|</?(tag)(?: +|\\n|/?>)[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$)|<(?!script|pre|style|textarea)([a-z][\\w-]*)(?:attribute)*? */?>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$)|</(?!script|pre|style|textarea)[a-z][\\w-]*\\s*>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ 	]*)+\\n|$))","i").replace("comment",We).replace("tag",we).replace("attribute",/ +[a-zA-Z:_][\w.:-]*(?: *= *"[^"\n]*"| *= *'[^'\n]*'| *= *[^\s"'=<>`]+)?/).getRegex(),Mt=g(Oe).replace("hr",re).replace("heading"," {0,3}#{1,6}(?:\\s|$)").replace("|lheading","").replace("|table","").replace("blockquote"," {0,3}>").replace("fences"," {0,3}(?:`{3,}(?=[^`\\n]*\\n)|~{3,})[^\\n]*\\n").replace("list"," {0,3}(?:[*+-]|1[.)])[ \\t]+[^ \\t\\n]").replace("html","</?(?:tag)(?: +|\\n|/?>)|<(?:script|pre|style|textarea|!--)").replace("tag",we).getRegex(),Zn=g(/^( {0,3}> ?(paragraph|[^\n]*)(?:\n|$))+/).replace("paragraph",Mt).getRegex(),Ue={blockquote:Zn,code:Fn,def:Nn,fences:In,heading:qn,hr:re,html:Un,lheading:Bt,list:Wn,newline:Dn,paragraph:Mt,table:F,text:On},et=g("^ *([^\\n ].*)\\n {0,3}((?:\\| *)?:?-+:? *(?:\\| *:?-+:? *)*(?:\\| *)?)(?:\\n((?:(?! *\\n|hr|heading|blockquote|code|fences|list|html).*(?:\\n|$))*)\\n*|$)").replace("hr",re).replace("heading"," {0,3}#{1,6}(?:\\s|$)").replace("blockquote"," {0,3}>").replace("code","(?: {4}| {0,3}	)[^\\n]").replace("fences"," {0,3}(?:`{3,}(?=[^`\\n]*\\n)|~{3,})[^\\n]*\\n").replace("list"," {0,3}(?:[*+-]|1[.)])[ \\t]").replace("html","</?(?:tag)(?: +|\\n|/?>)|<(?:script|pre|style|textarea|!--)").replace("tag",we).getRegex(),Hn={...Ue,lheading:jn,table:et,paragraph:g(Oe).replace("hr",re).replace("heading"," {0,3}#{1,6}(?:\\s|$)").replace("|lheading","").replace("table",et).replace("blockquote"," {0,3}>").replace("fences"," {0,3}(?:`{3,}(?=[^`\\n]*\\n)|~{3,})[^\\n]*\\n").replace("list"," {0,3}(?:[*+-]|1[.)])[ \\t]+[^ \\t\\n]").replace("html","</?(?:tag)(?: +|\\n|/?>)|<(?:script|pre|style|textarea|!--)").replace("tag",we).getRegex()},Jn={...Ue,html:g(`^ *(?:comment *(?:\\n|\\s*$)|<(tag)[\\s\\S]+?</\\1> *(?:\\n{2,}|\\s*$)|<tag(?:"[^"]*"|'[^']*'|\\s[^'"/>\\s]*)*?/?> *(?:\\n{2,}|\\s*$))`).replace("comment",We).replace(/tag/g,"(?!(?:a|em|strong|small|s|cite|q|dfn|abbr|data|time|code|var|samp|kbd|sub|sup|i|b|u|mark|ruby|rt|rp|bdi|bdo|span|br|wbr|ins|del|img)\\b)\\w+(?!:|[^\\w\\s@]*@)\\b").getRegex(),def:/^ *\[([^\]]+)\]: *<?([^\s>]+)>?(?: +(["(][^\n]+[")]))? *(?:\n+|$)/,heading:/^(#{1,6})(.*)(?:\n+|$)/,fences:F,lheading:/^(.+?)\n {0,3}(=+|-+) *(?:\n+|$)/,paragraph:g(Oe).replace("hr",re).replace("heading",` *#{1,6} *[^
]`).replace("lheading",Bt).replace("|table","").replace("blockquote"," {0,3}>").replace("|fences","").replace("|list","").replace("|html","").replace("|tag","").getRegex()},Vn=/^\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_`{|}~])/,Gn=/^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/,Pt=/^( {2,}|\\)\n(?!\s*$)/,Qn=/^(`+|[^`])(?:(?= {2,}\n)|[\s\S]*?(?:(?=[\\<!\[`*_]|\b_|$)|[^ ](?= {2,}\n)))/,H=/[\p{P}\p{S}]/u,xe=/[\s\p{P}\p{S}]/u,Ze=/[^\s\p{P}\p{S}]/u,Xn=g(/^((?![*_])punctSpace)/,"u").replace(/punctSpace/g,xe).getRegex(),Dt=/(?!~)[\p{P}\p{S}]/u,Kn=/(?!~)[\s\p{P}\p{S}]/u,Yn=/(?:[^\s\p{P}\p{S}]|~)/u,er=g(/link|precode-code|html/,"g").replace("link",/\[(?:[^\[\]`]|(?<a>`+)[^`]+\k<a>(?!`))*?\]\((?:\\[\s\S]|[^\\\(\)]|\((?:\\[\s\S]|[^\\\(\)])*\))*\)/).replace("precode-",Pn?"(?<!`)()":"(^^|[^`])").replace("code",/(?<b>`+)[^`]+\k<b>(?!`)/).replace("html",/<(?! )[^<>]*?>/).getRegex(),Ft=/^(?:\*+(?:((?!\*)punct)|([^\s*]))?)|^_+(?:((?!_)punct)|([^\s_]))?/,tr=g(Ft,"u").replace(/punct/g,H).getRegex(),nr=g(Ft,"u").replace(/punct/g,Dt).getRegex(),It="^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)|[^*]+(?=[^*])|(?!\\*)punct(\\*+)(?=[\\s]|$)|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)|(?!\\*)punctSpace(\\*+)(?=notPunctSpace)|[\\s](\\*+)(?!\\*)(?=punct)|(?!\\*)punct(\\*+)(?!\\*)(?=punct)|notPunctSpace(\\*+)(?=notPunctSpace)",rr=g(It,"gu").replace(/notPunctSpace/g,Ze).replace(/punctSpace/g,xe).replace(/punct/g,H).getRegex(),sr=g(It,"gu").replace(/notPunctSpace/g,Yn).replace(/punctSpace/g,Kn).replace(/punct/g,Dt).getRegex(),or=g("^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)|[^_]+(?=[^_])|(?!_)punct(_+)(?=[\\s]|$)|notPunctSpace(_+)(?!_)(?=punctSpace|$)|(?!_)punctSpace(_+)(?=notPunctSpace)|[\\s](_+)(?!_)(?=punct)|(?!_)punct(_+)(?!_)(?=punct)","gu").replace(/notPunctSpace/g,Ze).replace(/punctSpace/g,xe).replace(/punct/g,H).getRegex(),ar=g(/^~~?(?:((?!~)punct)|[^\s~])/,"u").replace(/punct/g,H).getRegex(),ir="^[^~]+(?=[^~])|(?!~)punct(~~?)(?=[\\s]|$)|notPunctSpace(~~?)(?!~)(?=punctSpace|$)|(?!~)punctSpace(~~?)(?=notPunctSpace)|[\\s](~~?)(?!~)(?=punct)|(?!~)punct(~~?)(?!~)(?=punct)|notPunctSpace(~~?)(?=notPunctSpace)",lr=g(ir,"gu").replace(/notPunctSpace/g,Ze).replace(/punctSpace/g,xe).replace(/punct/g,H).getRegex(),cr=g(/\\(punct)/,"gu").replace(/punct/g,H).getRegex(),hr=g(/^<(scheme:[^\s\x00-\x1f<>]*|email)>/).replace("scheme",/[a-zA-Z][a-zA-Z0-9+.-]{1,31}/).replace("email",/[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+(@)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+(?![-_])/).getRegex(),ur=g(We).replace("(?:-->|$)","-->").getRegex(),fr=g("^comment|^</[a-zA-Z][\\w:-]*\\s*>|^<[a-zA-Z][\\w-]*(?:attribute)*?\\s*/?>|^<\\?[\\s\\S]*?\\?>|^<![a-zA-Z]+\\s[\\s\\S]*?>|^<!\\[CDATA\\[[\\s\\S]*?\\]\\]>").replace("comment",ur).replace("attribute",/\s+[a-zA-Z:_][\w.:-]*(?:\s*=\s*"[^"]*"|\s*=\s*'[^']*'|\s*=\s*[^\s"'=<>`]+)?/).getRegex(),ue=/(?:\[(?:\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\])|[^\[\]\\`])*?/,pr=g(/^!?\[(label)\]\(\s*(href)(?:(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)(title))?\s*\)/).replace("label",ue).replace("href",/<(?:\\.|[^\n<>\\])+>|[^ \t\n\x00-\x1f]*/).replace("title",/"(?:\\"?|[^"\\])*"|'(?:\\'?|[^'\\])*'|\((?:\\\)?|[^)\\])*\)/).getRegex(),qt=g(/^!?\[(label)\]\[(ref)\]/).replace("label",ue).replace("ref",Ne).getRegex(),jt=g(/^!?\[(ref)\](?:\[\])?/).replace("ref",Ne).getRegex(),dr=g("reflink|nolink(?!\\()","g").replace("reflink",qt).replace("nolink",jt).getRegex(),tt=/[hH][tT][tT][pP][sS]?|[fF][tT][pP]/,He={_backpedal:F,anyPunctuation:cr,autolink:hr,blockSkip:er,br:Pt,code:Gn,del:F,delLDelim:F,delRDelim:F,emStrongLDelim:tr,emStrongRDelimAst:rr,emStrongRDelimUnd:or,escape:Vn,link:pr,nolink:jt,punctuation:Xn,reflink:qt,reflinkSearch:dr,tag:fr,text:Qn,url:F},gr={...He,link:g(/^!?\[(label)\]\((.*?)\)/).replace("label",ue).getRegex(),reflink:g(/^!?\[(label)\]\s*\[([^\]]*)\]/).replace("label",ue).getRegex()},Le={...He,emStrongRDelimAst:sr,emStrongLDelim:nr,delLDelim:ar,delRDelim:lr,url:g(/^((?:protocol):\/\/|www\.)(?:[a-zA-Z0-9\-]+\.?)+[^\s<]*|^email/).replace("protocol",tt).replace("email",/[A-Za-z0-9._+-]+(@)[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]*[a-zA-Z0-9])+(?![-_])/).getRegex(),_backpedal:/(?:[^?!.,:;*_'"~()&]+|\([^)]*\)|&(?![a-zA-Z0-9]+;$)|[?!.,:;*_'"~)]+(?!$))+/,del:/^(~~?)(?=[^\s~])((?:\\[\s\S]|[^\\])*?(?:\\[\s\S]|[^\s~\\]))\1(?=[^~]|$)/,text:g(/^([`~]+|[^`~])(?:(?= {2,}\n)|(?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)|[\s\S]*?(?:(?=[\\<!\[`*~_]|\b_|protocol:\/\/|www\.|$)|[^ ](?= {2,}\n)|[^a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-](?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)))/).replace("protocol",tt).getRegex()},kr={...Le,br:g(Pt).replace("{2,}","*").getRegex(),text:g(Le.text).replace("\\b_","\\b_| {2,}\\n").replace(/\{2,\}/g,"*").getRegex()},oe={normal:Ue,gfm:Hn,pedantic:Jn},V={normal:He,gfm:Le,breaks:kr,pedantic:gr},br={"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"},nt=t=>br[t];function L(t,e){if(e){if(y.escapeTest.test(t))return t.replace(y.escapeReplace,nt)}else if(y.escapeTestNoEncode.test(t))return t.replace(y.escapeReplaceNoEncode,nt);return t}function rt(t){try{t=encodeURI(t).replace(y.percentDecode,"%")}catch{return null}return t}function st(t,e){var o;let n=t.replace(y.findPipe,(l,i,a)=>{let h=!1,c=i;for(;--c>=0&&a[c]==="\\";)h=!h;return h?"|":" |"}),r=n.split(y.splitPipe),s=0;if(r[0].trim()||r.shift(),r.length>0&&!((o=r.at(-1))!=null&&o.trim())&&r.pop(),e)if(r.length>e)r.splice(e);else for(;r.length<e;)r.push("");for(;s<r.length;s++)r[s]=r[s].trim().replace(y.slashPipe,"|");return r}function A(t,e,n){let r=t.length;if(r===0)return"";let s=0;for(;s<r&&t.charAt(r-s-1)===e;)s++;return t.slice(0,r-s)}function ot(t){let e=t.split(`
`),n=e.length-1;for(;n>=0&&y.blankLine.test(e[n]);)n--;return e.length-n<=2?t:e.slice(0,n+1).join(`
`)}function mr(t,e){if(t.indexOf(e[1])===-1)return-1;let n=0;for(let r=0;r<t.length;r++)if(t[r]==="\\")r++;else if(t[r]===e[0])n++;else if(t[r]===e[1]&&(n--,n<0))return r;return n>0?-2:-1}function wr(t,e=0){let n=e,r="";for(let s of t)if(s==="	"){let o=4-n%4;r+=" ".repeat(o),n+=o}else r+=s,n++;return r}function at(t,e,n,r,s){let o=e.href,l=e.title||null,i=t[1].replace(s.other.outputLinkReplace,"$1");r.state.inLink=!0;let a={type:t[0].charAt(0)==="!"?"image":"link",raw:n,href:o,title:l,text:i,tokens:r.inlineTokens(i)};return r.state.inLink=!1,a}function xr(t,e,n){let r=t.match(n.other.indentCodeCompensation);if(r===null)return e;let s=r[1];return e.split(`
`).map(o=>{let l=o.match(n.other.beginningSpace);if(l===null)return o;let[i]=l;return i.length>=s.length?o.slice(s.length):o}).join(`
`)}var fe=class{constructor(t){k(this,"options");k(this,"rules");k(this,"lexer");this.options=t||O}space(t){let e=this.rules.block.newline.exec(t);if(e&&e[0].length>0)return{type:"space",raw:e[0]}}code(t){let e=this.rules.block.code.exec(t);if(e){let n=this.options.pedantic?e[0]:ot(e[0]),r=n.replace(this.rules.other.codeRemoveIndent,"");return{type:"code",raw:n,codeBlockStyle:"indented",text:r}}}fences(t){let e=this.rules.block.fences.exec(t);if(e){let n=e[0],r=xr(n,e[3]||"",this.rules);return{type:"code",raw:n,lang:e[2]?e[2].trim().replace(this.rules.inline.anyPunctuation,"$1"):e[2],text:r}}}heading(t){let e=this.rules.block.heading.exec(t);if(e){let n=e[2].trim();if(this.rules.other.endingHash.test(n)){let r=A(n,"#");(this.options.pedantic||!r||this.rules.other.endingSpaceChar.test(r))&&(n=r.trim())}return{type:"heading",raw:A(e[0],`
`),depth:e[1].length,text:n,tokens:this.lexer.inline(n)}}}hr(t){let e=this.rules.block.hr.exec(t);if(e)return{type:"hr",raw:A(e[0],`
`)}}blockquote(t){let e=this.rules.block.blockquote.exec(t);if(e){let n=A(e[0],`
`).split(`
`),r="",s="",o=[];for(;n.length>0;){let l=!1,i=[],a;for(a=0;a<n.length;a++)if(this.rules.other.blockquoteStart.test(n[a]))i.push(n[a]),l=!0;else if(!l)i.push(n[a]);else break;n=n.slice(a);let h=i.join(`
`),c=h.replace(this.rules.other.blockquoteSetextReplace,`
    $1`).replace(this.rules.other.blockquoteSetextReplace2,"");r=r?`${r}
${h}`:h,s=s?`${s}
${c}`:c;let u=this.lexer.state.top;if(this.lexer.state.top=!0,this.lexer.blockTokens(c,o,!0),this.lexer.state.top=u,n.length===0)break;let p=o.at(-1);if((p==null?void 0:p.type)==="code")break;if((p==null?void 0:p.type)==="blockquote"){let m=p,f=m.raw+`
`+n.join(`
`),v=this.blockquote(f);o[o.length-1]=v,r=r.substring(0,r.length-m.raw.length)+v.raw,s=s.substring(0,s.length-m.text.length)+v.text;break}else if((p==null?void 0:p.type)==="list"){let m=p,f=m.raw+`
`+n.join(`
`),v=this.list(f);o[o.length-1]=v,r=r.substring(0,r.length-p.raw.length)+v.raw,s=s.substring(0,s.length-m.raw.length)+v.raw,n=f.substring(o.at(-1).raw.length).split(`
`);continue}}return{type:"blockquote",raw:r,tokens:o,text:s}}}list(t){let e=this.rules.block.list.exec(t);if(e){let n=e[1].trim(),r=n.length>1,s={type:"list",raw:"",ordered:r,start:r?+n.slice(0,-1):"",loose:!1,items:[]};n=r?`\\d{1,9}\\${n.slice(-1)}`:`\\${n}`,this.options.pedantic&&(n=r?n:"[*+-]");let o=this.rules.other.listItemRegex(n),l=!1;for(;t;){let a=!1,h="",c="";if(!(e=o.exec(t))||this.rules.block.hr.test(t))break;h=e[0],t=t.substring(h.length);let u=wr(e[2].split(`
`,1)[0],e[1].length),p=t.split(`
`,1)[0],m=!u.trim(),f=0;if(this.options.pedantic?(f=2,c=u.trimStart()):m?f=e[1].length+1:(f=u.search(this.rules.other.nonSpaceChar),f=f>4?1:f,c=u.slice(f),f+=e[1].length),m&&this.rules.other.blankLine.test(p)&&(h+=p+`
`,t=t.substring(p.length+1),a=!0),!a){let v=this.rules.other.nextBulletRegex(f),w=this.rules.other.hrRegex(f),se=this.rules.other.fencesBeginRegex(f),M=this.rules.other.headingBeginRegex(f),ye=this.rules.other.htmlBeginRegex(f),Xt=this.rules.other.blockquoteBeginRegex(f);for(;t;){let _e=t.split(`
`,1)[0],J;if(p=_e,this.options.pedantic?(p=p.replace(this.rules.other.listReplaceNesting,"  "),J=p):J=p.replace(this.rules.other.tabCharGlobal,"    "),se.test(p)||M.test(p)||ye.test(p)||Xt.test(p)||v.test(p)||w.test(p))break;if(J.search(this.rules.other.nonSpaceChar)>=f||!p.trim())c+=`
`+J.slice(f);else{if(m||u.replace(this.rules.other.tabCharGlobal,"    ").search(this.rules.other.nonSpaceChar)>=4||se.test(u)||M.test(u)||w.test(u))break;c+=`
`+p}m=!p.trim(),h+=_e+`
`,t=t.substring(_e.length+1),u=J.slice(f)}}s.loose||(l?s.loose=!0:this.rules.other.doubleBlankLine.test(h)&&(l=!0)),s.items.push({type:"list_item",raw:h,task:!!this.options.gfm&&this.rules.other.listIsTask.test(c),loose:!1,text:c,tokens:[]}),s.raw+=h}let i=s.items.at(-1);if(i)i.raw=i.raw.trimEnd(),i.text=i.text.trimEnd();else return;s.raw=s.raw.trimEnd();for(let a of s.items){this.lexer.state.top=!1,a.tokens=this.lexer.blockTokens(a.text,[]);let h=a.tokens[0];if(a.task&&((h==null?void 0:h.type)==="text"||(h==null?void 0:h.type)==="paragraph")){a.text=a.text.replace(this.rules.other.listReplaceTask,""),h.raw=h.raw.replace(this.rules.other.listReplaceTask,""),h.text=h.text.replace(this.rules.other.listReplaceTask,"");for(let u=this.lexer.inlineQueue.length-1;u>=0;u--)if(this.rules.other.listIsTask.test(this.lexer.inlineQueue[u].src)){this.lexer.inlineQueue[u].src=this.lexer.inlineQueue[u].src.replace(this.rules.other.listReplaceTask,"");break}let c=this.rules.other.listTaskCheckbox.exec(a.raw);if(c){let u={type:"checkbox",raw:c[0]+" ",checked:c[0]!=="[ ]"};a.checked=u.checked,s.loose?a.tokens[0]&&["paragraph","text"].includes(a.tokens[0].type)&&"tokens"in a.tokens[0]&&a.tokens[0].tokens?(a.tokens[0].raw=u.raw+a.tokens[0].raw,a.tokens[0].text=u.raw+a.tokens[0].text,a.tokens[0].tokens.unshift(u)):a.tokens.unshift({type:"paragraph",raw:u.raw,text:u.raw,tokens:[u]}):a.tokens.unshift(u)}}else a.task&&(a.task=!1);if(!s.loose){let c=a.tokens.filter(p=>p.type==="space"),u=c.length>0&&c.some(p=>this.rules.other.anyLine.test(p.raw));s.loose=u}}if(s.loose)for(let a of s.items){a.loose=!0;for(let h of a.tokens)h.type==="text"&&(h.type="paragraph")}return s}}html(t){let e=this.rules.block.html.exec(t);if(e){let n=ot(e[0]);return{type:"html",block:!0,raw:n,pre:e[1]==="pre"||e[1]==="script"||e[1]==="style",text:n}}}def(t){let e=this.rules.block.def.exec(t);if(e){let n=e[1].toLowerCase().replace(this.rules.other.multipleSpaceGlobal," "),r=e[2]?e[2].replace(this.rules.other.hrefBrackets,"$1").replace(this.rules.inline.anyPunctuation,"$1"):"",s=e[3]?e[3].substring(1,e[3].length-1).replace(this.rules.inline.anyPunctuation,"$1"):e[3];return{type:"def",tag:n,raw:A(e[0],`
`),href:r,title:s}}}table(t){var l;let e=this.rules.block.table.exec(t);if(!e||!this.rules.other.tableDelimiter.test(e[2]))return;let n=st(e[1]),r=e[2].replace(this.rules.other.tableAlignChars,"").split("|"),s=(l=e[3])!=null&&l.trim()?e[3].replace(this.rules.other.tableRowBlankLine,"").split(`
`):[],o={type:"table",raw:A(e[0],`
`),header:[],align:[],rows:[]};if(n.length===r.length){for(let i of r)this.rules.other.tableAlignRight.test(i)?o.align.push("right"):this.rules.other.tableAlignCenter.test(i)?o.align.push("center"):this.rules.other.tableAlignLeft.test(i)?o.align.push("left"):o.align.push(null);for(let i=0;i<n.length;i++)o.header.push({text:n[i],tokens:this.lexer.inline(n[i]),header:!0,align:o.align[i]});for(let i of s)o.rows.push(st(i,o.header.length).map((a,h)=>({text:a,tokens:this.lexer.inline(a),header:!1,align:o.align[h]})));return o}}lheading(t){let e=this.rules.block.lheading.exec(t);if(e){let n=e[1].trim();return{type:"heading",raw:A(e[0],`
`),depth:e[2].charAt(0)==="="?1:2,text:n,tokens:this.lexer.inline(n)}}}paragraph(t){let e=this.rules.block.paragraph.exec(t);if(e){let n=e[1].charAt(e[1].length-1)===`
`?e[1].slice(0,-1):e[1];return{type:"paragraph",raw:e[0],text:n,tokens:this.lexer.inline(n)}}}text(t){let e=this.rules.block.text.exec(t);if(e)return{type:"text",raw:e[0],text:e[0],tokens:this.lexer.inline(e[0])}}escape(t){let e=this.rules.inline.escape.exec(t);if(e)return{type:"escape",raw:e[0],text:e[1]}}tag(t){let e=this.rules.inline.tag.exec(t);if(e)return!this.lexer.state.inLink&&this.rules.other.startATag.test(e[0])?this.lexer.state.inLink=!0:this.lexer.state.inLink&&this.rules.other.endATag.test(e[0])&&(this.lexer.state.inLink=!1),!this.lexer.state.inRawBlock&&this.rules.other.startPreScriptTag.test(e[0])?this.lexer.state.inRawBlock=!0:this.lexer.state.inRawBlock&&this.rules.other.endPreScriptTag.test(e[0])&&(this.lexer.state.inRawBlock=!1),{type:"html",raw:e[0],inLink:this.lexer.state.inLink,inRawBlock:this.lexer.state.inRawBlock,block:!1,text:e[0]}}link(t){let e=this.rules.inline.link.exec(t);if(e){let n=e[2].trim();if(!this.options.pedantic&&this.rules.other.startAngleBracket.test(n)){if(!this.rules.other.endAngleBracket.test(n))return;let o=A(n.slice(0,-1),"\\");if((n.length-o.length)%2===0)return}else{let o=mr(e[2],"()");if(o===-2)return;if(o>-1){let l=(e[0].indexOf("!")===0?5:4)+e[1].length+o;e[2]=e[2].substring(0,o),e[0]=e[0].substring(0,l).trim(),e[3]=""}}let r=e[2],s="";if(this.options.pedantic){let o=this.rules.other.pedanticHrefTitle.exec(r);o&&(r=o[1],s=o[3])}else s=e[3]?e[3].slice(1,-1):"";return r=r.trim(),this.rules.other.startAngleBracket.test(r)&&(this.options.pedantic&&!this.rules.other.endAngleBracket.test(n)?r=r.slice(1):r=r.slice(1,-1)),at(e,{href:r&&r.replace(this.rules.inline.anyPunctuation,"$1"),title:s&&s.replace(this.rules.inline.anyPunctuation,"$1")},e[0],this.lexer,this.rules)}}reflink(t,e){let n;if((n=this.rules.inline.reflink.exec(t))||(n=this.rules.inline.nolink.exec(t))){let r=(n[2]||n[1]).replace(this.rules.other.multipleSpaceGlobal," "),s=e[r.toLowerCase()];if(!s){let o=n[0].charAt(0);return{type:"text",raw:o,text:o}}return at(n,s,n[0],this.lexer,this.rules)}}emStrong(t,e,n=""){let r=this.rules.inline.emStrongLDelim.exec(t);if(!(!r||!r[1]&&!r[2]&&!r[3]&&!r[4]||r[4]&&n.match(this.rules.other.unicodeAlphaNumeric))&&(!(r[1]||r[3])||!n||this.rules.inline.punctuation.exec(n))){let s=[...r[0]].length-1,o,l,i=s,a=0,h=r[0][0]==="*"?this.rules.inline.emStrongRDelimAst:this.rules.inline.emStrongRDelimUnd;for(h.lastIndex=0,e=e.slice(-1*t.length+s);(r=h.exec(e))!==null;){if(o=r[1]||r[2]||r[3]||r[4]||r[5]||r[6],!o)continue;if(l=[...o].length,r[3]||r[4]){i+=l;continue}else if((r[5]||r[6])&&s%3&&!((s+l)%3)){a+=l;continue}if(i-=l,i>0)continue;l=Math.min(l,l+i+a);let c=[...r[0]][0].length,u=t.slice(0,s+r.index+c+l);if(Math.min(s,l)%2){let m=u.slice(1,-1);return{type:"em",raw:u,text:m,tokens:this.lexer.inlineTokens(m)}}let p=u.slice(2,-2);return{type:"strong",raw:u,text:p,tokens:this.lexer.inlineTokens(p)}}}}codespan(t){let e=this.rules.inline.code.exec(t);if(e){let n=e[2].replace(this.rules.other.newLineCharGlobal," "),r=this.rules.other.nonSpaceChar.test(n),s=this.rules.other.startingSpaceChar.test(n)&&this.rules.other.endingSpaceChar.test(n);return r&&s&&(n=n.substring(1,n.length-1)),{type:"codespan",raw:e[0],text:n}}}br(t){let e=this.rules.inline.br.exec(t);if(e)return{type:"br",raw:e[0]}}del(t,e,n=""){let r=this.rules.inline.delLDelim.exec(t);if(r&&(!r[1]||!n||this.rules.inline.punctuation.exec(n))){let s=[...r[0]].length-1,o,l,i=s,a=this.rules.inline.delRDelim;for(a.lastIndex=0,e=e.slice(-1*t.length+s);(r=a.exec(e))!==null;){if(o=r[1]||r[2]||r[3]||r[4]||r[5]||r[6],!o||(l=[...o].length,l!==s))continue;if(r[3]||r[4]){i+=l;continue}if(i-=l,i>0)continue;l=Math.min(l,l+i);let h=[...r[0]][0].length,c=t.slice(0,s+r.index+h+l),u=c.slice(s,-s);return{type:"del",raw:c,text:u,tokens:this.lexer.inlineTokens(u)}}}}autolink(t){let e=this.rules.inline.autolink.exec(t);if(e){let n,r;return e[2]==="@"?(n=e[1],r="mailto:"+n):(n=e[1],r=n),{type:"link",raw:e[0],text:n,href:r,tokens:[{type:"text",raw:n,text:n}]}}}url(t){var n;let e;if(e=this.rules.inline.url.exec(t)){let r,s;if(e[2]==="@")r=e[0],s="mailto:"+r;else{let o;do o=e[0],e[0]=((n=this.rules.inline._backpedal.exec(e[0]))==null?void 0:n[0])??"";while(o!==e[0]);r=e[0],e[1]==="www."?s="http://"+e[0]:s=e[0]}return{type:"link",raw:e[0],text:r,href:s,tokens:[{type:"text",raw:r,text:r}]}}}inlineText(t){let e=this.rules.inline.text.exec(t);if(e){let n=this.lexer.state.inRawBlock;return{type:"text",raw:e[0],text:e[0],escaped:n}}}},T=class ze{constructor(e){k(this,"tokens");k(this,"options");k(this,"state");k(this,"inlineQueue");k(this,"tokenizer");this.tokens=[],this.tokens.links=Object.create(null),this.options=e||O,this.options.tokenizer=this.options.tokenizer||new fe,this.tokenizer=this.options.tokenizer,this.tokenizer.options=this.options,this.tokenizer.lexer=this,this.inlineQueue=[],this.state={inLink:!1,inRawBlock:!1,top:!0};let n={other:y,block:oe.normal,inline:V.normal};this.options.pedantic?(n.block=oe.pedantic,n.inline=V.pedantic):this.options.gfm&&(n.block=oe.gfm,this.options.breaks?n.inline=V.breaks:n.inline=V.gfm),this.tokenizer.rules=n}static get rules(){return{block:oe,inline:V}}static lex(e,n){return new ze(n).lex(e)}static lexInline(e,n){return new ze(n).inlineTokens(e)}lex(e){e=e.replace(y.carriageReturn,`
`),this.blockTokens(e,this.tokens);for(let n=0;n<this.inlineQueue.length;n++){let r=this.inlineQueue[n];this.inlineTokens(r.src,r.tokens)}return this.inlineQueue=[],this.tokens}blockTokens(e,n=[],r=!1){var o,l,i;this.tokenizer.lexer=this,this.options.pedantic&&(e=e.replace(y.tabCharGlobal,"    ").replace(y.spaceLine,""));let s=1/0;for(;e;){if(e.length<s)s=e.length;else{this.infiniteLoopError(e.charCodeAt(0));break}let a;if((l=(o=this.options.extensions)==null?void 0:o.block)!=null&&l.some(c=>(a=c.call({lexer:this},e,n))?(e=e.substring(a.raw.length),n.push(a),!0):!1))continue;if(a=this.tokenizer.space(e)){e=e.substring(a.raw.length);let c=n.at(-1);a.raw.length===1&&c!==void 0?c.raw+=`
`:n.push(a);continue}if(a=this.tokenizer.code(e)){e=e.substring(a.raw.length);let c=n.at(-1);(c==null?void 0:c.type)==="paragraph"||(c==null?void 0:c.type)==="text"?(c.raw+=(c.raw.endsWith(`
`)?"":`
`)+a.raw,c.text+=`
`+a.text,this.inlineQueue.at(-1).src=c.text):n.push(a);continue}if(a=this.tokenizer.fences(e)){e=e.substring(a.raw.length),n.push(a);continue}if(a=this.tokenizer.heading(e)){e=e.substring(a.raw.length),n.push(a);continue}if(a=this.tokenizer.hr(e)){e=e.substring(a.raw.length),n.push(a);continue}if(a=this.tokenizer.blockquote(e)){e=e.substring(a.raw.length),n.push(a);continue}if(a=this.tokenizer.list(e)){e=e.substring(a.raw.length),n.push(a);continue}if(a=this.tokenizer.html(e)){e=e.substring(a.raw.length),n.push(a);continue}if(a=this.tokenizer.def(e)){e=e.substring(a.raw.length);let c=n.at(-1);(c==null?void 0:c.type)==="paragraph"||(c==null?void 0:c.type)==="text"?(c.raw+=(c.raw.endsWith(`
`)?"":`
`)+a.raw,c.text+=`
`+a.raw,this.inlineQueue.at(-1).src=c.text):this.tokens.links[a.tag]||(this.tokens.links[a.tag]={href:a.href,title:a.title},n.push(a));continue}if(a=this.tokenizer.table(e)){e=e.substring(a.raw.length),n.push(a);continue}if(a=this.tokenizer.lheading(e)){e=e.substring(a.raw.length),n.push(a);continue}let h=e;if((i=this.options.extensions)!=null&&i.startBlock){let c=1/0,u=e.slice(1),p;this.options.extensions.startBlock.forEach(m=>{p=m.call({lexer:this},u),typeof p=="number"&&p>=0&&(c=Math.min(c,p))}),c<1/0&&c>=0&&(h=e.substring(0,c+1))}if(this.state.top&&(a=this.tokenizer.paragraph(h))){let c=n.at(-1);r&&(c==null?void 0:c.type)==="paragraph"?(c.raw+=(c.raw.endsWith(`
`)?"":`
`)+a.raw,c.text+=`
`+a.text,this.inlineQueue.pop(),this.inlineQueue.at(-1).src=c.text):n.push(a),r=h.length!==e.length,e=e.substring(a.raw.length);continue}if(a=this.tokenizer.text(e)){e=e.substring(a.raw.length);let c=n.at(-1);(c==null?void 0:c.type)==="text"?(c.raw+=(c.raw.endsWith(`
`)?"":`
`)+a.raw,c.text+=`
`+a.text,this.inlineQueue.pop(),this.inlineQueue.at(-1).src=c.text):n.push(a);continue}if(e){this.infiniteLoopError(e.charCodeAt(0));break}}return this.state.top=!0,n}inline(e,n=[]){return this.inlineQueue.push({src:e,tokens:n}),n}inlineTokens(e,n=[]){var h,c,u,p,m;this.tokenizer.lexer=this;let r=e,s=null;if(this.tokens.links){let f=Object.keys(this.tokens.links);if(f.length>0)for(;(s=this.tokenizer.rules.inline.reflinkSearch.exec(r))!==null;)f.includes(s[0].slice(s[0].lastIndexOf("[")+1,-1))&&(r=r.slice(0,s.index)+"["+"a".repeat(s[0].length-2)+"]"+r.slice(this.tokenizer.rules.inline.reflinkSearch.lastIndex))}for(;(s=this.tokenizer.rules.inline.anyPunctuation.exec(r))!==null;)r=r.slice(0,s.index)+"++"+r.slice(this.tokenizer.rules.inline.anyPunctuation.lastIndex);let o;for(;(s=this.tokenizer.rules.inline.blockSkip.exec(r))!==null;)o=s[2]?s[2].length:0,r=r.slice(0,s.index+o)+"["+"a".repeat(s[0].length-o-2)+"]"+r.slice(this.tokenizer.rules.inline.blockSkip.lastIndex);r=((c=(h=this.options.hooks)==null?void 0:h.emStrongMask)==null?void 0:c.call({lexer:this},r))??r;let l=!1,i="",a=1/0;for(;e;){if(e.length<a)a=e.length;else{this.infiniteLoopError(e.charCodeAt(0));break}l||(i=""),l=!1;let f;if((p=(u=this.options.extensions)==null?void 0:u.inline)!=null&&p.some(w=>(f=w.call({lexer:this},e,n))?(e=e.substring(f.raw.length),n.push(f),!0):!1))continue;if(f=this.tokenizer.escape(e)){e=e.substring(f.raw.length),n.push(f);continue}if(f=this.tokenizer.tag(e)){e=e.substring(f.raw.length),n.push(f);continue}if(f=this.tokenizer.link(e)){e=e.substring(f.raw.length),n.push(f);continue}if(f=this.tokenizer.reflink(e,this.tokens.links)){e=e.substring(f.raw.length);let w=n.at(-1);f.type==="text"&&(w==null?void 0:w.type)==="text"?(w.raw+=f.raw,w.text+=f.text):n.push(f);continue}if(f=this.tokenizer.emStrong(e,r,i)){e=e.substring(f.raw.length),n.push(f);continue}if(f=this.tokenizer.codespan(e)){e=e.substring(f.raw.length),n.push(f);continue}if(f=this.tokenizer.br(e)){e=e.substring(f.raw.length),n.push(f);continue}if(f=this.tokenizer.del(e,r,i)){e=e.substring(f.raw.length),n.push(f);continue}if(f=this.tokenizer.autolink(e)){e=e.substring(f.raw.length),n.push(f);continue}if(!this.state.inLink&&(f=this.tokenizer.url(e))){e=e.substring(f.raw.length),n.push(f);continue}let v=e;if((m=this.options.extensions)!=null&&m.startInline){let w=1/0,se=e.slice(1),M;this.options.extensions.startInline.forEach(ye=>{M=ye.call({lexer:this},se),typeof M=="number"&&M>=0&&(w=Math.min(w,M))}),w<1/0&&w>=0&&(v=e.substring(0,w+1))}if(f=this.tokenizer.inlineText(v)){e=e.substring(f.raw.length),f.raw.slice(-1)!=="_"&&(i=f.raw.slice(-1)),l=!0;let w=n.at(-1);(w==null?void 0:w.type)==="text"?(w.raw+=f.raw,w.text+=f.text):n.push(f);continue}if(e){this.infiniteLoopError(e.charCodeAt(0));break}}return n}infiniteLoopError(e){let n="Infinite loop on byte: "+e;if(this.options.silent)console.error(n);else throw new Error(n)}},pe=class{constructor(t){k(this,"options");k(this,"parser");this.options=t||O}space(t){return""}code({text:t,lang:e,escaped:n}){var o;let r=(o=(e||"").match(y.notSpaceStart))==null?void 0:o[0],s=t.replace(y.endingNewline,"")+`
`;return r?'<pre><code class="language-'+L(r)+'">'+(n?s:L(s,!0))+`</code></pre>
`:"<pre><code>"+(n?s:L(s,!0))+`</code></pre>
`}blockquote({tokens:t}){return`<blockquote>
${this.parser.parse(t)}</blockquote>
`}html({text:t}){return t}def(t){return""}heading({tokens:t,depth:e}){return`<h${e}>${this.parser.parseInline(t)}</h${e}>
`}hr(t){return`<hr>
`}list(t){let e=t.ordered,n=t.start,r="";for(let l=0;l<t.items.length;l++){let i=t.items[l];r+=this.listitem(i)}let s=e?"ol":"ul",o=e&&n!==1?' start="'+n+'"':"";return"<"+s+o+`>
`+r+"</"+s+`>
`}listitem(t){return`<li>${this.parser.parse(t.tokens)}</li>
`}checkbox({checked:t}){return"<input "+(t?'checked="" ':"")+'disabled="" type="checkbox"> '}paragraph({tokens:t}){return`<p>${this.parser.parseInline(t)}</p>
`}table(t){let e="",n="";for(let s=0;s<t.header.length;s++)n+=this.tablecell(t.header[s]);e+=this.tablerow({text:n});let r="";for(let s=0;s<t.rows.length;s++){let o=t.rows[s];n="";for(let l=0;l<o.length;l++)n+=this.tablecell(o[l]);r+=this.tablerow({text:n})}return r&&(r=`<tbody>${r}</tbody>`),`<table>
<thead>
`+e+`</thead>
`+r+`</table>
`}tablerow({text:t}){return`<tr>
${t}</tr>
`}tablecell(t){let e=this.parser.parseInline(t.tokens),n=t.header?"th":"td";return(t.align?`<${n} align="${t.align}">`:`<${n}>`)+e+`</${n}>
`}strong({tokens:t}){return`<strong>${this.parser.parseInline(t)}</strong>`}em({tokens:t}){return`<em>${this.parser.parseInline(t)}</em>`}codespan({text:t}){return`<code>${L(t,!0)}</code>`}br(t){return"<br>"}del({tokens:t}){return`<del>${this.parser.parseInline(t)}</del>`}link({href:t,title:e,tokens:n}){let r=this.parser.parseInline(n),s=rt(t);if(s===null)return r;t=s;let o='<a href="'+t+'"';return e&&(o+=' title="'+L(e)+'"'),o+=">"+r+"</a>",o}image({href:t,title:e,text:n,tokens:r}){r&&(n=this.parser.parseInline(r,this.parser.textRenderer));let s=rt(t);if(s===null)return L(n);t=s;let o=`<img src="${t}" alt="${L(n)}"`;return e&&(o+=` title="${L(e)}"`),o+=">",o}text(t){return"tokens"in t&&t.tokens?this.parser.parseInline(t.tokens):"escaped"in t&&t.escaped?t.text:L(t.text)}},Je=class{strong({text:t}){return t}em({text:t}){return t}codespan({text:t}){return t}del({text:t}){return t}html({text:t}){return t}text({text:t}){return t}link({text:t}){return""+t}image({text:t}){return""+t}br(){return""}checkbox({raw:t}){return t}},R=class Ae{constructor(e){k(this,"options");k(this,"renderer");k(this,"textRenderer");this.options=e||O,this.options.renderer=this.options.renderer||new pe,this.renderer=this.options.renderer,this.renderer.options=this.options,this.renderer.parser=this,this.textRenderer=new Je}static parse(e,n){return new Ae(n).parse(e)}static parseInline(e,n){return new Ae(n).parseInline(e)}parse(e){var r,s;this.renderer.parser=this;let n="";for(let o=0;o<e.length;o++){let l=e[o];if((s=(r=this.options.extensions)==null?void 0:r.renderers)!=null&&s[l.type]){let a=l,h=this.options.extensions.renderers[a.type].call({parser:this},a);if(h!==!1||!["space","hr","heading","code","table","blockquote","list","html","def","paragraph","text"].includes(a.type)){n+=h||"";continue}}let i=l;switch(i.type){case"space":{n+=this.renderer.space(i);break}case"hr":{n+=this.renderer.hr(i);break}case"heading":{n+=this.renderer.heading(i);break}case"code":{n+=this.renderer.code(i);break}case"table":{n+=this.renderer.table(i);break}case"blockquote":{n+=this.renderer.blockquote(i);break}case"list":{n+=this.renderer.list(i);break}case"checkbox":{n+=this.renderer.checkbox(i);break}case"html":{n+=this.renderer.html(i);break}case"def":{n+=this.renderer.def(i);break}case"paragraph":{n+=this.renderer.paragraph(i);break}case"text":{n+=this.renderer.text(i);break}default:{let a='Token with "'+i.type+'" type was not found.';if(this.options.silent)return console.error(a),"";throw new Error(a)}}}return n}parseInline(e,n=this.renderer){var s,o;this.renderer.parser=this;let r="";for(let l=0;l<e.length;l++){let i=e[l];if((o=(s=this.options.extensions)==null?void 0:s.renderers)!=null&&o[i.type]){let h=this.options.extensions.renderers[i.type].call({parser:this},i);if(h!==!1||!["escape","html","link","image","strong","em","codespan","br","del","text"].includes(i.type)){r+=h||"";continue}}let a=i;switch(a.type){case"escape":{r+=n.text(a);break}case"html":{r+=n.html(a);break}case"link":{r+=n.link(a);break}case"image":{r+=n.image(a);break}case"checkbox":{r+=n.checkbox(a);break}case"strong":{r+=n.strong(a);break}case"em":{r+=n.em(a);break}case"codespan":{r+=n.codespan(a);break}case"br":{r+=n.br(a);break}case"del":{r+=n.del(a);break}case"text":{r+=n.text(a);break}default:{let h='Token with "'+a.type+'" type was not found.';if(this.options.silent)return console.error(h),"";throw new Error(h)}}}return r}},ie,Q=(ie=class{constructor(t){k(this,"options");k(this,"block");this.options=t||O}preprocess(t){return t}postprocess(t){return t}processAllTokens(t){return t}emStrongMask(t){return t}provideLexer(t=this.block){return t?T.lex:T.lexInline}provideParser(t=this.block){return t?R.parse:R.parseInline}},k(ie,"passThroughHooks",new Set(["preprocess","postprocess","processAllTokens","emStrongMask"])),k(ie,"passThroughHooksRespectAsync",new Set(["preprocess","postprocess","processAllTokens"])),ie),Ot=class{constructor(...t){k(this,"defaults",qe());k(this,"options",this.setOptions);k(this,"parse",this.parseMarkdown(!0));k(this,"parseInline",this.parseMarkdown(!1));k(this,"Parser",R);k(this,"Renderer",pe);k(this,"TextRenderer",Je);k(this,"Lexer",T);k(this,"Tokenizer",fe);k(this,"Hooks",Q);this.use(...t)}walkTokens(t,e){var r,s;let n=[];for(let o of t)switch(n=n.concat(e.call(this,o)),o.type){case"table":{let l=o;for(let i of l.header)n=n.concat(this.walkTokens(i.tokens,e));for(let i of l.rows)for(let a of i)n=n.concat(this.walkTokens(a.tokens,e));break}case"list":{let l=o;n=n.concat(this.walkTokens(l.items,e));break}default:{let l=o;(s=(r=this.defaults.extensions)==null?void 0:r.childTokens)!=null&&s[l.type]?this.defaults.extensions.childTokens[l.type].forEach(i=>{let a=l[i].flat(1/0);n=n.concat(this.walkTokens(a,e))}):l.tokens&&(n=n.concat(this.walkTokens(l.tokens,e)))}}return n}use(...t){let e=this.defaults.extensions||{renderers:{},childTokens:{}};return t.forEach(n=>{let r={...n};if(r.async=this.defaults.async||r.async||!1,n.extensions&&(n.extensions.forEach(s=>{if(!s.name)throw new Error("extension name required");if("renderer"in s){let o=e.renderers[s.name];o?e.renderers[s.name]=function(...l){let i=s.renderer.apply(this,l);return i===!1&&(i=o.apply(this,l)),i}:e.renderers[s.name]=s.renderer}if("tokenizer"in s){if(!s.level||s.level!=="block"&&s.level!=="inline")throw new Error("extension level must be 'block' or 'inline'");let o=e[s.level];o?o.unshift(s.tokenizer):e[s.level]=[s.tokenizer],s.start&&(s.level==="block"?e.startBlock?e.startBlock.push(s.start):e.startBlock=[s.start]:s.level==="inline"&&(e.startInline?e.startInline.push(s.start):e.startInline=[s.start]))}"childTokens"in s&&s.childTokens&&(e.childTokens[s.name]=s.childTokens)}),r.extensions=e),n.renderer){let s=this.defaults.renderer||new pe(this.defaults);for(let o in n.renderer){if(!(o in s))throw new Error(`renderer '${o}' does not exist`);if(["options","parser"].includes(o))continue;let l=o,i=n.renderer[l],a=s[l];s[l]=(...h)=>{let c=i.apply(s,h);return c===!1&&(c=a.apply(s,h)),c||""}}r.renderer=s}if(n.tokenizer){let s=this.defaults.tokenizer||new fe(this.defaults);for(let o in n.tokenizer){if(!(o in s))throw new Error(`tokenizer '${o}' does not exist`);if(["options","rules","lexer"].includes(o))continue;let l=o,i=n.tokenizer[l],a=s[l];s[l]=(...h)=>{let c=i.apply(s,h);return c===!1&&(c=a.apply(s,h)),c}}r.tokenizer=s}if(n.hooks){let s=this.defaults.hooks||new Q;for(let o in n.hooks){if(!(o in s))throw new Error(`hook '${o}' does not exist`);if(["options","block"].includes(o))continue;let l=o,i=n.hooks[l],a=s[l];Q.passThroughHooks.has(o)?s[l]=h=>{if(this.defaults.async&&Q.passThroughHooksRespectAsync.has(o))return(async()=>{let u=await i.call(s,h);return a.call(s,u)})();let c=i.call(s,h);return a.call(s,c)}:s[l]=(...h)=>{if(this.defaults.async)return(async()=>{let u=await i.apply(s,h);return u===!1&&(u=await a.apply(s,h)),u})();let c=i.apply(s,h);return c===!1&&(c=a.apply(s,h)),c}}r.hooks=s}if(n.walkTokens){let s=this.defaults.walkTokens,o=n.walkTokens;r.walkTokens=function(l){let i=[];return i.push(o.call(this,l)),s&&(i=i.concat(s.call(this,l))),i}}this.defaults={...this.defaults,...r}}),this}setOptions(t){return this.defaults={...this.defaults,...t},this}lexer(t,e){return T.lex(t,e??this.defaults)}parser(t,e){return R.parse(t,e??this.defaults)}parseMarkdown(t){return(e,n)=>{let r={...n},s={...this.defaults,...r},o=this.onError(!!s.silent,!!s.async);if(this.defaults.async===!0&&r.async===!1)return o(new Error("marked(): The async option was set to true by an extension. Remove async: false from the parse options object to return a Promise."));if(typeof e>"u"||e===null)return o(new Error("marked(): input parameter is undefined or null"));if(typeof e!="string")return o(new Error("marked(): input parameter is of type "+Object.prototype.toString.call(e)+", string expected"));if(s.hooks&&(s.hooks.options=s,s.hooks.block=t),s.async)return(async()=>{let l=s.hooks?await s.hooks.preprocess(e):e,i=await(s.hooks?await s.hooks.provideLexer(t):t?T.lex:T.lexInline)(l,s),a=s.hooks?await s.hooks.processAllTokens(i):i;s.walkTokens&&await Promise.all(this.walkTokens(a,s.walkTokens));let h=await(s.hooks?await s.hooks.provideParser(t):t?R.parse:R.parseInline)(a,s);return s.hooks?await s.hooks.postprocess(h):h})().catch(o);try{s.hooks&&(e=s.hooks.preprocess(e));let l=(s.hooks?s.hooks.provideLexer(t):t?T.lex:T.lexInline)(e,s);s.hooks&&(l=s.hooks.processAllTokens(l)),s.walkTokens&&this.walkTokens(l,s.walkTokens);let i=(s.hooks?s.hooks.provideParser(t):t?R.parse:R.parseInline)(l,s);return s.hooks&&(i=s.hooks.postprocess(i)),i}catch(l){return o(l)}}}onError(t,e){return n=>{if(n.message+=`
Please report this to https://github.com/markedjs/marked.`,t){let r="<p>An error occurred:</p><pre>"+L(n.message+"",!0)+"</pre>";return e?Promise.resolve(r):r}if(e)return Promise.reject(n);throw n}}},j=new Ot;function b(t,e){return j.parse(t,e)}b.options=b.setOptions=function(t){return j.setOptions(t),b.defaults=j.defaults,At(b.defaults),b};b.getDefaults=qe;b.defaults=O;b.use=function(...t){return j.use(...t),b.defaults=j.defaults,At(b.defaults),b};b.walkTokens=function(t,e){return j.walkTokens(t,e)};b.parseInline=j.parseInline;b.Parser=R;b.parser=R.parse;b.Renderer=pe;b.TextRenderer=Je;b.Lexer=T;b.lexer=T.lex;b.Tokenizer=fe;b.Hooks=Q;b.parse=b;b.options;b.setOptions;b.use;b.walkTokens;b.parseInline;R.parse;T.lex;let Nt=!1;const ms=t=>{Nt=t},_=t=>t.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"),yr=/\.(png|jpe?g|gif|webp|bmp|ico|avif|tiff?|svg)$/i;function _r(t){let e="",n=!0;for(const r of t)/[\p{L}\p{N}]/u.test(r)?(e+=r.toLowerCase(),n=!1):n||(e+="-",n=!0);return e.replace(/-+$/,"")}function Wt(t,e,n){let r=t.trim(),s=null;if(n){const l=e.trim();l&&/^[0-9]+$/.test(l)&&(s=l)}if(r.startsWith("http:")||r.startsWith("https:")||r.startsWith("data:"))return`<img src="${_(r)}" alt="${_(e)}" loading="lazy">`;if(yr.test(r)){const l=s?` style="max-width:${s}px"`:"";return`<img data-embed="${_(r)}" alt="${_(e)}"${l}>`}const o=e===""||/^[0-9]+$/.test(e)?r.split("/").pop()??r:e;return`<a class="wikilink attachment" href="#" data-path="${_(r)}">${_(o)}</a>`}const vr={name:"wikiembed",level:"inline",start:t=>t.indexOf("!["),tokenizer(t){const e=/^!\[\[([^\][|]+?)(?:\|([^\][]*))?\]\]/.exec(t);if(e)return{type:"wikiembed",raw:e[0],target:e[1],label:e[2]??""}},renderer:t=>Wt(t.target,t.label,!0)},Sr={name:"wikilink",level:"inline",start:t=>t.indexOf("[["),tokenizer(t){const e=/^\[\[([^\][|]+?)(?:\|([^\][]*))?\]\]/.exec(t);if(!e)return;const n=e[1].trim();return{type:"wikilink",raw:e[0],target:n,label:(e[2]??e[1]).trim()||n}},renderer:t=>{const{target:e,label:n}=t;return`<a class="wikilink" href="#" data-wikilink="${_(e)}">${_(n)}</a>`}},$r={name:"mdhighlight",level:"inline",start:t=>t.indexOf("=="),tokenizer(t){const e=/^==(\S(?:[^=\n]*\S)?)==/.exec(t);if(e)return{type:"mdhighlight",raw:e[0],tokens:this.lexer.inlineTokens(e[1])}},renderer(t){return`<mark>${this.parser.parseInline(t.tokens??[])}</mark>`}};let X=new Map,Ut=new Set;const it=/^ {0,3}\[\^([^\]\s]+)\]:[ \t]*/,Zt=t=>(X.has(t)||X.set(t,X.size+1),X.get(t)),Tr={name:"footnoteref",level:"inline",start:t=>t.indexOf("[^"),tokenizer(t){const e=/^\[\^([^\]\s]+)\]/.exec(t);if(!(!e||!Ut.has(e[1])))return{type:"footnoteref",raw:e[0],label:e[1]}},renderer:t=>`<sup class="footnote-reference"><a href="#${_(t.label)}">${Zt(t.label)}</a></sup>`},Rr={name:"footnotedef",level:"block",start:t=>{const e=t.search(/\n {0,3}\[\^[^\]\s]+\]:/);return e<0?void 0:e+1},tokenizer(t){const e=it.exec(t);if(!e)return;const n=t.split(`
`);let r=1;for(;r<n.length&&!(!n[r].trim()?!/^ {4}\S/.test(n[r+1]??""):it.test(n[r]));)r++;const s=n.slice(0,r).join(`
`)+(r<n.length?`
`:""),o=s.slice(e[0].length).replace(/\n {4}/g,`
`);return{type:"footnotedef",raw:s,label:e[1],tokens:this.lexer.blockTokens(o,[])}},renderer(t){const e=Zt(t.label);return`<div class="footnote-definition" id="${_(t.label)}"><sup class="footnote-definition-label">${e}</sup>
${this.parser.parse(t.tokens??[])}</div>
`}},Cr={name:"pagebreak",level:"block",tokenizer(t){const e=/^ {0,3}<!--\s*page[ -]?break\s*-->[ \t]*(?:\n+|$)/.exec(t)??/^ {0,3}\\(?:newpage|pagebreak)[ \t]*(?:\n[ \t]*(?:\n+|$)|$)/.exec(t);return e?{type:"pagebreak",raw:e[0]}:void 0},renderer:()=>`<div class="page-break" role="separator"></div>
`},Ht=new Ot({gfm:!0});Ht.use({extensions:[vr,Sr,$r,Tr,Rr,Cr],renderer:{image({href:t,text:e}){return Wt(t,e,!1)},link(t){const e=t.href,n=this.parser.parseInline(t.tokens);if(e.startsWith("#")||e.includes(":")||e.startsWith("//")){const s=t.title?` title="${_(t.title)}"`:"";return`<a href="${_(e)}"${s}>${n}</a>`}return`<a class="wikilink" href="#" data-path="${_(e)}">${n}</a>`},heading(t){const e=this.parser.parseInline(t.tokens);return`<h${t.depth} id="${_r(t.text)}">${e}</h${t.depth}>
`}}});const Lr=/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$)/;function zr(t){const e=t.replace(Lr,"");return X=new Map,Ut=new Set(Array.from(e.matchAll(/^ {0,3}\[\^([^\]\s]+)\]:/gm),n=>n[1])),Ht.parse(e,{breaks:Nt,async:!1})}const Ar=`# text — Catppuccin Latte: the clean light flavor (catppuccin.com).
# See text-dark.toml for the token reference.

name = "Catppuccin Latte"
dark = false

[colors]
bg = "#eff1f5"
bg-panel = "#e6e9ef"
bg-hover = "#dce0e8"
fg = "#4c4f69"
fg-muted = "#8c8fa1"
accent = "#8839ef"
heading = "#7287fd"
link = "#1e66f5"
tag = "#179299"
quote = "#6c6f85"
code = "#fe640b"
code-bg = "#e6e9ef"
border = "#dce0e8"
cursor = "#dc8a78"
selection = "#ccd0da"
highlight = "#f2dfa8"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Er=`# text — Catppuccin Mocha: soothing dark pastels (catppuccin.com).
# See text-dark.toml for the token reference.

name = "Catppuccin Mocha"
dark = true

[colors]
bg = "#1e1e2e"
bg-panel = "#181825"
bg-hover = "#313244"
fg = "#cdd6f4"
fg-muted = "#7f849c"
accent = "#cba6f7"
heading = "#b4befe"
link = "#89b4fa"
tag = "#94e2d5"
quote = "#a6adc8"
code = "#fab387"
code-bg = "#27273a"
border = "#313244"
cursor = "#f5e0dc"
selection = "#45475a"
highlight = "#4a4335"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Br=`# text — Dracula: the high-contrast purple/pink dark classic (draculatheme.com).
# See text-dark.toml for the token reference.

name = "Dracula"
dark = true

[colors]
bg = "#282a36"
bg-panel = "#21222c"
bg-hover = "#343746"
fg = "#f8f8f2"
fg-muted = "#6272a4"
accent = "#bd93f9"
heading = "#ff79c6"
link = "#8be9fd"
tag = "#50fa7b"
quote = "#bcc4e0"
code = "#f1fa8c"
code-bg = "#2f3140"
border = "#343746"
cursor = "#f8f8f2"
selection = "#44475a"
highlight = "#4e4a2a"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Mr=`# text — Emotion Side B Dark: crisp charcoal page, the album's bright blue and
# hot pink on the chrome. Blue on tabs/buttons/links/caret; pink on the active
# file and selection (see the sibling .css). See text-dark.toml for tokens.

name = "Emotion Side B Dark"
dark = true

[colors]
bg = "#0f1115"
bg-panel = "#15181e"
bg-hover = "#1d212a"
fg = "#eef0f4"
fg-muted = "#888e9a"
accent = "#3d9bff"
heading = "#f2f4f8"
link = "#3d9bff"
tag = "#ff5fa0"
quote = "#888e9a"
code = "#ff8fb8"
code-bg = "#1b1620"
border = "#242833"
cursor = "#3d9bff"
selection = "#3a2030"
highlight = "#4a3f1d"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Pr=`# text — Emotion Side B: crisp white page, the album's bright blue and hot
# pink saved for the chrome. Blue rides the tabs/buttons/links/caret; pink
# marks the active file and your selection (see the sibling .css for placement).
# See text-dark.toml for the token reference.

name = "Emotion Side B"
dark = false

[colors]
bg = "#ffffff"
bg-panel = "#f7f8fc"
bg-hover = "#eef1f8"
fg = "#16181d"
fg-muted = "#8a8f9b"
accent = "#2b8fff"
heading = "#14161b"
link = "#2b8fff"
tag = "#ff4f9a"
quote = "#8a8f9b"
code = "#c2266e"
code-bg = "#fdeef5"
border = "#e6e8f0"
cursor = "#2b8fff"
selection = "#ffd6e6"
highlight = "#ffec8a"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Dr=`# text — GitHub Light: stark white and gray, straight off the platform.
# See text-dark.toml for the token reference.

name = "GitHub Light"
dark = false

[colors]
bg = "#ffffff"
bg-panel = "#f6f8fa"
bg-hover = "#eaeef2"
fg = "#1f2328"
fg-muted = "#656d76"
accent = "#0969da"
heading = "#1f2328"
link = "#0969da"
tag = "#8250df"
quote = "#656d76"
code = "#cf222e"
code-bg = "#f6f8fa"
border = "#d8dee4"
cursor = "#1f2328"
selection = "#b6d7ff"
highlight = "#fff8c5"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Fr=`# text — Gruvbox Light: the warm, retro counterpart to Gruvbox.
# See text-dark.toml for the token reference.

name = "Gruvbox Light"
dark = false

[colors]
bg = "#fbf1c7"
bg-panel = "#f4e8be"
bg-hover = "#ebdbb2"
fg = "#3c3836"
fg-muted = "#7c6f64"
accent = "#af3a03"
heading = "#9d0006"
link = "#076678"
tag = "#8f3f71"
quote = "#427b58"
code = "#b57614"
code-bg = "#f2e5bc"
border = "#d5c4a1"
cursor = "#3c3836"
selection = "#e6d5a3"
highlight = "#e8cd7d"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Ir=`# text — Gruvbox: warm retro-groove dark (github.com/morhetz/gruvbox).
# See text-dark.toml for the token reference.

name = "Gruvbox"
dark = true

[colors]
bg = "#282828"
bg-panel = "#1d2021"
bg-hover = "#3c3836"
fg = "#ebdbb2"
fg-muted = "#928374"
accent = "#fe8019"
heading = "#fabd2f"
link = "#83a598"
tag = "#d3869b"
quote = "#b8bb26"
code = "#8ec07c"
code-bg = "#32302f"
border = "#3c3836"
cursor = "#ebdbb2"
selection = "#504945"
highlight = "#4f3f16"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,qr=`# text — iA Writer Dark: the signature minimalist look, inverted. Near-black
# paper, warm grey ink, one calm blue accent. See text-dark.toml for tokens.

name = "iA Writer Dark"
dark = true

[colors]
bg = "#1a1a1a"
bg-panel = "#202020"
bg-hover = "#2a2a2a"
fg = "#cfcfcf"
fg-muted = "#6f6f6f"
accent = "#5c9cdb"
heading = "#f2f2f2"
link = "#5c9cdb"
tag = "#8a8a8a"
quote = "#8f8f8f"
code = "#bdbdbd"
code-bg = "#222222"
border = "#2c2c2c"
cursor = "#5c9cdb"
selection = "#27384a"
highlight = "#57491a"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,jr=`# text — iA Writer: clean minimalist white with the signature blue accent.
# See text-dark.toml for the token reference.

name = "iA Writer"
dark = false

[colors]
bg = "#fcfcfc"
bg-panel = "#f3f3f3"
bg-hover = "#e9e9e9"
fg = "#1a1a1a"
fg-muted = "#9b9b9b"
accent = "#1d9bf0"
heading = "#000000"
link = "#1d9bf0"
tag = "#7a7a7a"
quote = "#6f6f6f"
code = "#4a4a4a"
code-bg = "#f3f3f3"
border = "#e4e4e4"
cursor = "#1d9bf0"
selection = "#cce7fb"
highlight = "#ffec8a"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Or=`# text — Monokai Calm: monokai's voice, desaturated to easy-evening levels.
# See text-dark.toml for the token reference.

name = "Monokai Calm"
dark = true

[colors]
bg = "#2a2a26"
bg-panel = "#232320"
bg-hover = "#32322d"
fg = "#d8d8d2"
fg-muted = "#8f8f85"
accent = "#a6c969"
heading = "#dfd06e"
link = "#87c5c0"
tag = "#c489b2"
quote = "#9c9c90"
code = "#d3a96c"
code-bg = "#32322d"
border = "#3a3a34"
cursor = "#d8d8d2"
selection = "#45453d"
highlight = "#55511f"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Nr=`# text — Nord Light: the Snow Storm palette, frost accents on cool white.
# See text-dark.toml for the token reference.

name = "Nord Light"
dark = false

[colors]
bg = "#eceff4"
bg-panel = "#e5e9f0"
bg-hover = "#dde3ec"
fg = "#2e3440"
fg-muted = "#60718c"
accent = "#5e81ac"
heading = "#2e3440"
link = "#5e81ac"
tag = "#b48ead"
quote = "#4c566a"
code = "#bf616a"
code-bg = "#e5e9f0"
border = "#d8dee9"
cursor = "#2e3440"
selection = "#d2dae6"
highlight = "#f3e1b0"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Wr=`# text — Nord: the arctic, muted blue palette (nordtheme.com).
# See text-dark.toml for the token reference.

name = "Nord"
dark = true

[colors]
bg = "#2e3440"
bg-panel = "#3b4252"
bg-hover = "#434c5e"
fg = "#d8dee9"
fg-muted = "#7b88a1"
accent = "#88c0d0"
heading = "#eceff4"
link = "#81a1c1"
tag = "#b48ead"
quote = "#a3be8c"
code = "#ebcb8b"
code-bg = "#3b4252"
border = "#3b4252"
cursor = "#d8dee9"
selection = "#434c5e"
highlight = "#4d4530"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Ur=`# text — Solarized Dark: Ethan Schoonover's precision palette (ethanschoonover.com/solarized).
# See text-dark.toml for the token reference.

name = "Solarized Dark"
dark = true

[colors]
bg = "#002b36"
bg-panel = "#073642"
bg-hover = "#0a4250"
fg = "#93a1a1"
fg-muted = "#586e75"
accent = "#b58900"
heading = "#fdf6e3"
link = "#268bd2"
tag = "#6c71c4"
quote = "#859900"
code = "#2aa198"
code-bg = "#073642"
border = "#073642"
cursor = "#93a1a1"
selection = "#0e4a59"
highlight = "#4a4515"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Zr=`# text — Solarized Light: Ethan Schoonover's classic low-contrast prose palette.
# See text-dark.toml for the token reference.

name = "Solarized Light"
dark = false

[colors]
bg = "#fdf6e3"
bg-panel = "#eee8d5"
bg-hover = "#e8e1cd"
fg = "#657b83"
fg-muted = "#93a1a1"
accent = "#268bd2"
heading = "#586e75"
link = "#268bd2"
tag = "#6c71c4"
quote = "#859900"
code = "#cb4b16"
code-bg = "#f3ecd9"
border = "#e8e0c9"
cursor = "#657b83"
selection = "#e3dcc4"
highlight = "#efdb87"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Hr=`# text — theme file
#
# Drop a copy of this file in this folder, change the colors, and it appears
# in the theme picker (Ctrl+Shift+T). An optional sibling <name>.css file is
# injected verbatim for anything tokens can't reach.
#
# tokens:
#   bg         editor background          fg         body text
#   bg-panel   sidebar / panel background fg-muted   secondary text, syntax marks
#   bg-hover   hover / active row         accent     interactive highlights, cursor line
#   heading    markdown headings          link       links and wikilinks
#   tag        #tags                      quote      blockquotes
#   code       inline code / monospans    code-bg    code block background
#   border     hairlines                  cursor     caret
#   selection  text selection             highlight  ==highlighted== text wash

name = "Text Dark"
dark = true

[colors]
bg = "#151618"
bg-panel = "#1b1d20"
bg-hover = "#222428"
fg = "#d4d4d0"
fg-muted = "#84878c"
accent = "#8fb4d8"
heading = "#e8e6e0"
link = "#8fb4d8"
tag = "#a8a3c7"
quote = "#9aa3a8"
code = "#c9b99a"
code-bg = "#1f2125"
border = "#26282c"
cursor = "#d4d4d0"
selection = "#2c3a48"
highlight = "#4d4020"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Jr=`# text — Text Light: paper-white counterpart to Text Dark.
# See text-dark.toml for the token reference.

name = "Text Light"
dark = false

[colors]
bg = "#faf9f6"
bg-panel = "#f1efe9"
bg-hover = "#e9e6dd"
fg = "#2c2c2a"
fg-muted = "#8b8880"
accent = "#4a6e8a"
heading = "#1c1c1a"
link = "#41637c"
tag = "#6d5f8f"
quote = "#6b6f72"
code = "#6d5f3f"
code-bg = "#efede5"
border = "#e2dfd6"
cursor = "#2c2c2a"
selection = "#d9e2ea"
highlight = "#ffef9e"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Vr=`# text — Tokyo Day: the bright daytime variant of Tokyo Night.
# See text-dark.toml for the token reference.

name = "Tokyo Day"
dark = false

[colors]
bg = "#e1e2e7"
bg-panel = "#d6d8df"
bg-hover = "#cbcfdb"
fg = "#3760bf"
fg-muted = "#7086b5"
accent = "#2e7de9"
heading = "#006a83"
link = "#2e7de9"
tag = "#9854f1"
quote = "#587539"
code = "#b15c00"
code-bg = "#d6d8df"
border = "#c4c8da"
cursor = "#3760bf"
selection = "#b6bfe2"
highlight = "#f0dfa6"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Gr=`# text — Tokyo Night: neon dusk-to-night blues and purples.
# See text-dark.toml for the token reference.

name = "Tokyo Night"
dark = true

[colors]
bg = "#1a1b26"
bg-panel = "#16161e"
bg-hover = "#292e42"
fg = "#a9b1d6"
fg-muted = "#565f89"
accent = "#7aa2f7"
heading = "#c0caf5"
link = "#7dcfff"
tag = "#bb9af7"
quote = "#9ece6a"
code = "#e0af68"
code-bg = "#1f2335"
border = "#292e42"
cursor = "#c0caf5"
selection = "#33467c"
highlight = "#46402a"

[fonts]
editor = "ui-monospace, 'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace"
ui = "system-ui, sans-serif"
`,Qr=`/* Emotion Side B Dark — hot pink on the active file row against blue chrome. */
.tree-row.current {
  background: color-mix(in srgb, #ff5fa0 18%, transparent);
  color: #ff7fb4;
  box-shadow: inset 3px 0 0 #ff5fa0;
}
.tree-row.current .tree-icon {
  opacity: 0.9;
}
`,Xr=`/* Emotion Side B — put the hot pink on the active file row so it reads
   against the blue tabs/buttons. Tokens carry the blue; this carries the pink. */
.tree-row.current {
  background: color-mix(in srgb, #ff4f9a 14%, transparent);
  color: #e23e86;
  box-shadow: inset 3px 0 0 #ff4f9a;
}
.tree-row.current .tree-icon {
  opacity: 0.9;
}
`,Kr=Object.assign({"../../src-tauri/themes/catppuccin-latte.toml":Ar,"../../src-tauri/themes/catppuccin-mocha.toml":Er,"../../src-tauri/themes/dracula.toml":Br,"../../src-tauri/themes/emotion-side-b-dark.toml":Mr,"../../src-tauri/themes/emotion-side-b.toml":Pr,"../../src-tauri/themes/github-light.toml":Dr,"../../src-tauri/themes/gruvbox-light.toml":Fr,"../../src-tauri/themes/gruvbox.toml":Ir,"../../src-tauri/themes/ia-writer-dark.toml":qr,"../../src-tauri/themes/ia-writer.toml":jr,"../../src-tauri/themes/monokai-calm.toml":Or,"../../src-tauri/themes/nord-light.toml":Nr,"../../src-tauri/themes/nord.toml":Wr,"../../src-tauri/themes/solarized-dark.toml":Ur,"../../src-tauri/themes/solarized-light.toml":Zr,"../../src-tauri/themes/text-dark.toml":Hr,"../../src-tauri/themes/text-light.toml":Jr,"../../src-tauri/themes/tokyo-day.toml":Vr,"../../src-tauri/themes/tokyo-night.toml":Gr}),Yr=Object.assign({"../../src-tauri/themes/emotion-side-b-dark.css":Qr,"../../src-tauri/themes/emotion-side-b.css":Xr}),lt=t=>(t.split("/").pop()??t).replace(/\.[^.]*$/,"");function es(t){let e="",n=!1;const r={colors:{},fonts:{}};let s=null;for(const o of t.split(`
`)){const l=o.trim();if(!l||l.startsWith("#"))continue;const i=/^\[([A-Za-z0-9_-]+)\]$/.exec(l);if(i){s=r[i[1]]??(r[i[1]]={});continue}const a=/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(l);if(!a)continue;const h=a[1];let c=a[2].trim(),u;const p=/^"((?:[^"\\]|\\.)*)"|^'([^']*)'/.exec(c);p?u=p[1]!==void 0?p[1].replace(/\\(.)/g,"$1"):p[2]:u=c.split("#")[0].trim(),s?s[h]=u:h==="name"?e=u:h==="dark"&&(n=u==="true")}return{name:e,dark:n,colors:r.colors,fonts:r.fonts}}let ve=null;function ts(){if(ve)return ve;const t=new Map(Object.entries(Yr).map(([n,r])=>[lt(n),r])),e=[];for(const[n,r]of Object.entries(Kr)){const s=lt(n);try{const o=es(r);e.push({id:s,name:o.name||s,dark:o.dark,colors:o.colors,fonts:o.fonts,css:t.get(s)??null})}catch(o){console.error(`theme ${s}:`,o)}}return e.sort((n,r)=>n.name.localeCompare(r.name)),ve=e,e}const ns=4*1024*1024,rs=2*1024*1024,ct=500,ss=new Set(["md","markdown","mdown","txt","text","json","yaml","yml","toml","ini","cfg","conf","csv","tsv","log","tex","bib","org","rst","adoc","html","htm","css","js","ts","jsx","tsx","py","rs","sh","bash","zsh","fish","c","h","cpp","hpp","go","rb","lua","sql","xml","svg","env","gitignore","fountain"]),os=new Set(["png","jpg","jpeg","gif","webp","bmp","ico","avif","tiff","tif","mp3","wav","ogg","oga","m4a","flac","opus","aac","weba","mp4","m4v","webm","mov","mkv","ogv","pdf"]),Jt=t=>{const e=t.lastIndexOf(".");return e>0?t.slice(e+1).toLowerCase():null},Ve=t=>{const e=Jt(t);return e===null||ss.has(e)},as=t=>Ve(t)||os.has(Jt(t)??""),d=t=>{const e=t.trim().replace(/\/+$/,"");return e===""||e==="/"?"":e.startsWith("/")?e:`/${e}`},Ee=(t,e)=>`${d(t)}/${e}`,de=t=>t.slice(t.lastIndexOf("/")+1),te=t=>t.slice(0,t.lastIndexOf("/")),is=(t,e)=>e.slice(d(t).length).replace(/^\//,""),$=new Map,C=new Map;function Vt(t,e){const n=t.toLowerCase(),r=C.get(n)??Ie,s=Ye(e,r);return s?{body:s,convertedFrom:null}:(C.set(n,{...r,encoding:"UTF-8"}),{body:Ye(e,C.get(n)),convertedFrom:r.encoding})}const S=new Map,Z=new Map;function x(t,e){const n=z(t);if($.set(t.path_lower,{rev:t.rev,mtime:n}),ee({...t,".tag":"file"}),e!==void 0&&Ve(t.name)){Z.delete(t.path_lower);const r={rev:t.rev,text:e,mtime:n,path:t.path_display,size:t.size,format:C.get(t.path_lower)??Ie};S.set(t.path_lower,r),ln({pathLower:t.path_lower,...r})}}function U(t){const e=`${t}/`;for(const n of[$,S,Z])for(const r of n.keys())(r===t||r.startsWith(e))&&n.delete(r);cn(t)}pn(t=>void $.set(t.path_lower,{rev:t.rev,mtime:z(t)}),U);const E=t=>t!==null&&t[".tag"]!=="folder";function Gt(t){t.length&&window.dispatchEvent(new CustomEvent(en,{detail:t}))}async function ne(t){const e=new Set(await bn(t));for(const[n,r]of Z){if(!n.startsWith(t.prefix))continue;Z.delete(n);const s=t.rows.get(n);(s==null?void 0:s[".tag"])==="file"&&s.rev!==r&&e.add(s.path_display)}Gt([...e])}function ht(t){const e=t.toLowerCase(),n=Re(e);(async()=>{var l,i;if(n)return ne(n);const s=(l=$.get(e))==null?void 0:l.rev,o=await he(t);if(((i=$.get(e))==null?void 0:i.rev)===s){if(E(o)){if(Z.delete(e),o.rev===s)return;x(o)}else U(e);Gt([t])}})().catch(()=>{})}async function Qt(t){const e=S.get(t)??await hn(t);if(!(e!=null&&e.format))return null;const n=$.get(t);return!n||n.rev===e.rev?e:null}let ls=null;const cs=()=>ls??(ls=an().then(t=>{for(const{pathLower:e,...n}of t)S.has(e)||S.set(e,n)}));async function hs(t){const e=t.filter(s=>{var o;return((o=S.get(s.path_lower))==null?void 0:o.rev)!==s.rev});let n=0;const r=async()=>{var s,o;for(;n<e.length;){const l=e[n++],{resp:i,meta:a}=await Y(l.path_lower),h=await i.arrayBuffer();if(((s=S.get(l.path_lower))==null?void 0:s.rev)===((o=$.get(l.path_lower))==null?void 0:o.rev))continue;const{text:c,format:u}=Ce(h);C.set(a.path_lower,u),x(a,c)}};await Promise.all(Array.from({length:Math.min(6,e.length)},r))}async function Se(t){const e=be(d(t));await Promise.all([e.loaded,cs()]);const n=s=>{if(!e.cursor||!(s instanceof TypeError))throw s};await ne(e).catch(n);for(const s of S.keys())s.startsWith(e.prefix)&&!e.rows.has(s)&&(S.delete(s),kt(s));const r=[...e.rows.values()].filter(s=>s[".tag"]==="file"&&Ve(s.name)&&s.size<=ns&&!s.name.startsWith("."));return await hs(r).catch(n),r.flatMap(s=>S.get(s.path_lower)??[])}async function us(t,e,n){const r=d(t);me(r.toLowerCase());const{body:s,convertedFrom:o}=Vt(r,e);let l;const i=$.get(r.toLowerCase());if(n===null)l="overwrite";else if(i&&i.mtime===n)l={".tag":"update",update:i.rev};else{const a=await he(r);if(!E(a))l="add";else{if(z(a)!==n)return x(a),{mtime:z(a),conflict:!0,converted_from:null};l={".tag":"update",update:a.rev}}}try{const a=await D(r,s,l);return x(a,e),{mtime:z(a),conflict:!1,converted_from:o}}catch(a){if(a instanceof W&&le(a.error,"conflict")){const h=await he(r);return E(h)?x(h):U(r.toLowerCase()),{mtime:E(h)?z(h):0,conflict:!0,converted_from:null}}throw $.delete(r.toLowerCase()),S.delete(r.toLowerCase()),kt(r.toLowerCase()),a}}async function fs(t){const e=be(d(t));await e.loaded;const n={},r=async s=>{var o;if(!(s[".tag"]!=="file"||s.name!==".corkboard"))try{let l=(o=await Qt(s.path_lower))==null?void 0:o.text;if(l===void 0){const{resp:c,meta:u}=await Y(s.path_lower);l=await c.text(),x(u,l)}const i=JSON.parse(l).order,a=Array.isArray(i)?i.filter(c=>typeof c=="string"):[],h=`${te(s.path_lower)}/`===e.prefix;a.length&&(n[h?d(t):te(s.path_display)]=a)}catch{}};return await Promise.all([...e.rows.values()].map(r)),n}function ps(t,e,n){let r=n.path,s=r.toLowerCase();if(!(!s.startsWith(e)||t.has(s)))for(t.set(s,{".tag":"file",name:de(r),path_display:r,path_lower:s,rev:"",size:n.bytes.byteLength,server_modified:new Date(n.added).toISOString()});(s=te(s)).startsWith(e)&&!t.has(s);)r=te(r),t.set(s,{".tag":"folder",name:de(r),path_display:r,path_lower:s})}async function ds(t){const e=d(t),n=be(e);await Promise.all([n.loaded,Fe()]),n.cursor?ne(n).catch(()=>{}):await ne(n);const r=new Map(n.rows);for(const i of Rt())ps(r,n.prefix,i);const s=new Map,o={name:"",path:e,is_dir:!0,mtime:0,children:[]};s.set(e.toLowerCase(),o);for(const i of r.values())i[".tag"]==="folder"&&s.set(i.path_lower,{name:i.name,path:i.path_display,is_dir:!0,mtime:0,children:[]});for(const i of r.values()){const a=s.get(te(i.path_lower));!a||i.name.startsWith(".")||(i[".tag"]==="folder"?a.children.push(s.get(i.path_lower)):as(i.name)&&a.children.push({name:i.name,path:i.path_display,is_dir:!1,mtime:z(i),children:null}))}const l=i=>{const a=c=>c.name.toLowerCase(),h=[...i.filter(c=>c.is_dir).sort((c,u)=>a(c).localeCompare(a(u))),...i.filter(c=>!c.is_dir).sort((c,u)=>a(c).localeCompare(a(u)))];for(const c of h)c.children&&(c.children=l(c.children));return h};return l(o.children)}const ut=t=>{const e=new Uint8Array(t);let n="";const r=32768;for(let s=0;s<e.length;s+=r)n+=String.fromCharCode(...e.subarray(s,s+r));return btoa(n)},ft=t=>{const e=atob(t),n=new Uint8Array(e.length);for(let r=0;r<e.length;r++)n[r]=e.charCodeAt(r);return n},pt=new Map,K=()=>Lt(t=>x(t),(t,e)=>window.dispatchEvent(new CustomEvent(tn,{detail:{path:t,why:e}})));async function ae(t){const e=d(t).toLowerCase(),n=()=>[...Rt()].some(r=>`${r.path.toLowerCase()}/`.startsWith(`${e}/`));if(n()&&await K(),n())throw new Error("an image here is still waiting to upload")}async function dt(t){const e=d(t),n=e.toLowerCase();await Promise.all([dn(),Fe()]);const r=ce(n);if(r)return{bytes:r.bytes,mtime:Math.floor(r.added/1e3)};const s=$.get(n),o=s&&await yn(s.rev);if(o)return{bytes:o,mtime:s.mtime};const{resp:l,meta:i}=await Y(e),a=await l.arrayBuffer();return x(i),Tt(i.rev,a),{bytes:a,mtime:z(i)}}async function ws(t,e,n){const r=Ee(t,e);return await $n(r,await n.arrayBuffer()),K(),r}let $e=null;const gt={listTree:ds,folderOrders:fs,writeFile:us,readFile:async(t,e)=>{const n=d(t).toLowerCase(),r=e?null:await Qt(n);if(r)return S.set(n,r),$.set(n,{rev:r.rev,mtime:r.mtime}),C.set(n,r.format),Z.set(n,r.rev),ht(d(t)),{content:r.text,mtime:r.mtime,...r.format};const{resp:s,meta:o}=await Y(d(t)),{text:l,format:i}=Ce(await s.arrayBuffer(),e);return C.set(d(t).toLowerCase(),i),x(o,l),{content:l,mtime:z(o),...i}},setFileFormat:async(t,e,n)=>{const r=d(t).toLowerCase(),s=C.get(r)??Ie;C.set(r,{encoding:e??s.encoding,eol:n??s.eol})},newDraft:async(t,e)=>{const n=`${d(e??"")}/drafts`,r=await D(`${n}/${t}`,"","add",!0);return x(r,""),r.path_display},discardEmptyDraft:async t=>{const e=await he(d(t));!E(e)||e.size>0||await gt.trashPath(t)},moveFile:(t,e)=>gt.renamePath(t,e),readImage:async t=>{const{bytes:e,mtime:n}=await dt(t);return{base64:ut(e),mtime:n}},statMtime:async t=>{const e=d(t),n=ce(e.toLowerCase());if(n)return Math.floor(n.added/1e3);const r=$.get(e.toLowerCase());if(r)return ht(e),r.mtime;const s=await sn(e);if(!E(s))throw new Error(`${t} is a folder`);return z(s)},createFile:async t=>{var n;const e=d(t).toLowerCase();if((n=Re(e))!=null&&n.rows.has(e))throw new Error(`${t} already exists`);try{x(await D(d(t),"","add"),"")}catch(r){throw r instanceof W&&le(r.error,"conflict")?new Error(`${t} already exists`):r}},createDir:async t=>{var n,r;const e=d(t).toLowerCase();if(((r=(n=Re(e))==null?void 0:n.rows.get(e))==null?void 0:r[".tag"])!=="folder")try{const{metadata:s}=await P("files/create_folder_v2",{path:d(t),autorename:!1});ee({...s,".tag":"folder"})}catch(s){if(s instanceof W&&le(s.error,"conflict"))return;throw s}},renamePath:async(t,e)=>{await ae(t);const{metadata:n}=await P("files/move_v2",{from_path:d(t),to_path:d(e),autorename:!1}),r=C.get(d(t).toLowerCase());r&&C.set(d(e).toLowerCase(),r),U(d(t).toLowerCase()),n[".tag"]==="file"&&x(n),gn(d(t).toLowerCase(),n)},copyPath:async(t,e)=>{await ae(t);const n=await P("files/copy_v2",{from_path:d(t),to_path:Ee(e,de(d(t))),autorename:!0});return E(n.metadata)?x(n.metadata):ee(n.metadata),n.metadata.path_display},overwriteBase64:async(t,e)=>{x(await D(d(t),ft(e),"overwrite"))},importFile:()=>{throw new Error("importFile is desktop-only")},writeBase64:async(t,e,n)=>{const r=await D(Ee(t,e),ft(n),"add",!0);return x(r),r.path_display},trashPath:async t=>{const e=d(t).toLowerCase();if(ce(e)){if(await K(),ce(e))return Ct(e)}else await ae(t);await P("files/delete_v2",{path:d(t)}),U(e),vt(e)},readBase64:async t=>ut((await dt(t)).bytes),writeTextFile:async(t,e)=>{me(d(t).toLowerCase()),x(await D(d(t),Vt(d(t),e).body,"overwrite"),e)},copyFile:async(t,e)=>{await ae(t);try{await P("files/delete_v2",{path:d(e)})}catch(r){if(!(r instanceof W&&le(r.error,"not_found")))throw r}U(d(e).toLowerCase());const{metadata:n}=await P("files/copy_v2",{from_path:d(t),to_path:d(e),autorename:!1});E(n)&&x(n)},searchText:async(t,e,n)=>{if(!e.trim())return[];const r=!(n!=null&&n.case_sensitive)&&!new RegExp("\\p{Lu}","u").test(e),s=e.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");let o=n!=null&&n.regex?e:s;n!=null&&n.whole_word&&(o=`\\b(?:${o})\\b`);let l;try{l=new RegExp(o,r?"gui":"gu")}catch{throw new Error("bad pattern")}const i=[];for(const a of await Se(t)){const h=a.text.split(`
`);for(let c=0;c<h.length;c++){const u=[];l.lastIndex=0;for(const p of h[c].matchAll(l))if(p.index>=400||(u.push([p.index,Math.min(p.index+p[0].length,400)]),p[0].length===0))break;if(u.length&&(i.push({path:a.path,line:c+1,text:h[c].slice(0,400),matches:u}),i.length>=ct))return i}}return i},snapshotFile:async()=>!1,listHistory:async t=>{try{return(await P("files/list_revisions",{path:d(t),mode:"path",limit:40})).entries.map(n=>{const r=Math.floor(Date.parse(n.server_modified)/1e3);return pt.set(`${t}@${r}`,n.rev),{ts:r,bytes:n.size}})}catch{return[]}},readHistory:async(t,e)=>{const n=pt.get(`${t}@${e}`);if(!n)throw new Error("that version is no longer listed");const{resp:r}=await Y(`rev:${n}`);return Ce(await r.arrayBuffer()).text},findBacklinks:async(t,e)=>{if(!e.trim())return[];const n=e.trim().replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),r=new RegExp(`\\[\\[${n}\\s*([|#][^\\]]*)?\\]\\]`,"i"),s=[];for(const o of await Se(t)){const l=o.text.split(`
`);for(let i=0;i<l.length;i++){const a=r.exec(l[i]);if(a&&(s.push({path:o.path,line:i+1,text:l[i].slice(0,400),matches:[[a.index,Math.min(a.index+a[0].length,400)]]}),s.length>=ct))return s}}return s},collectNotes:async t=>{const e=[];for(const n of await Se(t)){const r=de(n.path);if(!Mn(r)||n.size>rs)continue;const{fields:s,tags:o,tasks:l}=Bn(n.text);e.push({path:n.path,rel:is(t,n.path),name:r.replace(/\.[^.]*$/,""),mtime:n.mtime,tags:o,fields:s,tasks:l})}return e},openWindow:async(t,e)=>{const n=new URL(location.origin+location.pathname);t&&n.searchParams.set("root",t),e&&n.searchParams.set("file",e),window.open(n.toString(),"_blank")},windowInitParams:async()=>{const t=new URLSearchParams(location.search),e=t.get("root"),n=t.get("file");return e||n?{root:e,file:n}:null},renderPreview:async t=>zr(t),listThemes:async()=>ts(),themesDirPath:async()=>"",loadConfig:async()=>Ln(),saveConfig:async t=>zn(t),watchRoot:async t=>{const e=$e===null;if($e=d(t),K(),!e)return;const n=()=>{document.visibilityState==="visible"&&(ne(be($e)).catch(()=>{}),K())};document.addEventListener("visibilitychange",n),window.addEventListener("online",n)}};export{_s as auth,gt as dropboxBackend,ws as queueImage,ms as setSingleLineBreaks};
