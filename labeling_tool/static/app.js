const $ = id => document.getElementById(id);
let activeType = "extraction", tasks = [], currentTask = null, itemIndex = 0;
let image = new Image(), boxes = [], selected = -1, drag = null, savedLabels = {};
let statuses = {};   // { taskId: true/false } = marked completed after review
let scale = 1, mode = "extraction";

const HANDLE = 5;     // handle half-size (screen px)
const MIN_SIZE = 8;   // smallest allowed box (screen px)

async function api(url, options={}) {
  const r = await fetch(url, {headers:{"Content-Type":"application/json"}, ...options});
  if (!r.ok) throw new Error((await r.json().catch(()=>({}))).error || `Request failed: ${r.status}`);
  return r.json();
}
function showDashboard(){ $("dashboard").classList.remove("hidden"); $("workspace").classList.add("hidden"); loadTasks(); }
function typeName(t){return t==="extraction"?"Line Extraction":"Text Transcription";}
function selectType(t){
  activeType=t;
  document.querySelectorAll(".type-card").forEach(b=>b.classList.toggle("selected",b.dataset.type===t));
  $("taskHeading").textContent=typeName(t)+" tasks";
  $("emptyState").querySelector("code").textContent=t==="extraction"?"python import_images.py ./page_images --images-per-task 10":"python import_cropped_lines.py --lines-per-task 50";
  renderTasks();
}
async function loadTasks(){try{tasks=await api("/api/tasks");statuses=await api("/api/task-status").catch(()=>({}));renderTasks();}catch(e){$("taskList").innerHTML=`<p class="muted">${e.message}</p>`;}}

// Bulk export button (one button, works for whichever task type is active)
const bulkExportBtn = document.createElement("button");
bulkExportBtn.className = "btn light";
bulkExportBtn.style.marginBottom = "16px";
$("taskList").before(bulkExportBtn);

function renderTasks(){
  // Bulk export is available for every task type
  bulkExportBtn.style.display = "inline-block";

  // Disable export when there are no completed tasks of the active type
  bulkExportBtn.disabled = !tasks.some(
    t => t.type === activeType && statuses[t.id]
  );
  bulkExportBtn.textContent = `↓ Export All Completed ${typeName(activeType)} Tasks`;

  const list=tasks.filter(t=>t.type===activeType);
  $("taskCount").textContent=`${list.length} TASK${list.length===1?"":"S"}`;
  $("taskList").innerHTML="";
  $("emptyState").classList.toggle("hidden",list.length>0);
  list.forEach(t=>{
    const row=document.createElement("div");row.className="task-row";
    const symbol=t.type==="extraction"?"▧":"ក";
    row.innerHTML=`<div class="task-symbol">${symbol}</div><div class="task-info"><strong>${esc(t.name)}</strong><small>${t.items.length} ${t.type==="extraction"?"page image(s)":"cropped line(s)"} · ${esc(t.id)}</small></div><span class="task-status ${statuses[t.id]?"complete":"pending"}">${statuses[t.id]?"✓ Completed":"Not completed"}</span><button class="task-done-btn">${statuses[t.id]?"Reopen":"Mark complete"}</button><button class="task-open">Open task →</button>`;
    row.querySelector(".task-open").onclick=()=>openTask(t.id);
    row.querySelector(".task-done-btn").onclick=async()=>{try{await setCompleted(t.id,!statuses[t.id]);renderTasks();}catch(e){alert(e.message);}};
    $("taskList").appendChild(row);
  });
}

bulkExportBtn.onclick = async () => {
  const type = activeType;
  const completedTasks = tasks.filter(t => t.type === type && statuses[t.id]);

  if (!completedTasks.length) {
    alert(`There are no completed ${typeName(type).toLowerCase()} tasks to export.`);
    return;
  }

  try {
    bulkExportBtn.disabled = true;
    bulkExportBtn.textContent = "Preparing export...";

    const response = await fetch(`/api/tasks/export-completed?type=${encodeURIComponent(type)}`);
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || "Export failed.");
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `completed_${type}_tasks.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    alert(error.message);
  } finally {
    renderTasks();   // restores the label and disabled state for the active type
  }
};

// Manual "completed" flag, stored on the server so your export code can filter by it.
async function setCompleted(id,value){
  const r=await api(`/api/tasks/${id}/status`,{method:"POST",body:JSON.stringify({completed:value})});
  statuses[id]=!!r.completed;
  if(currentTask&&currentTask.id===id)updateDoneBtn();
}
const doneBtn=document.createElement("button");doneBtn.className="btn light";doneBtn.id="doneBtn";
$("exportBtn").before(doneBtn);
function updateDoneBtn(){
  const d=!!(currentTask&&statuses[currentTask.id]);
  doneBtn.textContent=d?"✓ Completed (click to reopen)":"Mark as completed";
  doneBtn.classList.toggle("primary",!d);
}
doneBtn.onclick=async()=>{try{await saveCurrent();await setCompleted(currentTask.id,!statuses[currentTask.id]);}catch(e){alert(e.message);}};

function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
document.querySelectorAll(".type-card").forEach(b=>b.onclick=()=>selectType(b.dataset.type));
$("homeLink").onclick=e=>{e.preventDefault();showDashboard();};$("backBtn").onclick=showDashboard;

async function openTask(id){
  try{
    currentTask=await api(`/api/tasks/${id}`);mode=currentTask.type;itemIndex=0;
    savedLabels={};
    $("dashboard").classList.add("hidden");$("workspace").classList.remove("hidden");
    $("workType").textContent=mode==="extraction"?"LINE EXTRACTION":"TEXT TRANSCRIPTION";
    $("workName").textContent=currentTask.name;
    $("extractPanel").classList.toggle("hidden",mode!=="extraction");
    $("transcribePanel").classList.toggle("hidden",mode!=="transcription");
    $("canvasToolbar").classList.toggle("hidden",mode!=="extraction");
    $("cropBtn").classList.toggle("hidden",mode!=="extraction");
    $("exportBtn").href=`/api/tasks/${id}/export`;updateDoneBtn();
    if(mode==="transcription") savedLabels=await api(`/api/tasks/${id}/labels`).catch(()=>({}));
    await loadItem();
  }catch(e){alert(e.message);}
}
async function loadItem(){
  const filename=currentTask.items[itemIndex];
  $("itemCounter").textContent=`${itemIndex+1} / ${currentTask.items.length}`;
  $("prevBtn").disabled=itemIndex===0;$("nextBtn").disabled=itemIndex===currentTask.items.length-1;
  $("imageFilename").textContent=filename;
  if(mode==="extraction"){
    const anns=await api(`/api/tasks/${currentTask.id}/annotation-data`).catch(()=>({}));
    boxes=anns[filename]||[];selected=-1;drag=null;
    image=new Image();image.onload=()=>drawCanvas();image.src=`/media/${currentTask.id}/${encodeURIComponent(filename)}`;
    $("boxCount").textContent=boxes.length;
    $("saveStatus").textContent="Ready";
  }else{
    $("linePreview").src=`/media/${currentTask.id}/${encodeURIComponent(filename)}`;
    $("transcription").value=savedLabels[filename]||"";
    $("saveStatus").textContent="Ready";
  }
}
function canvasSetup(){
  const c=$("annotCanvas"), maxW=Math.max(400,$("imageStage").clientWidth-40);
  scale=Math.min(1,maxW/image.naturalWidth);
  c.width=Math.round(image.naturalWidth*scale);c.height=Math.round(image.naturalHeight*scale);
}

/* ---------- helpers for editing boxes ---------- */
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
function markUnsaved(){ $("saveStatus").textContent="Unsaved changes"; }
function handlePoints(b){
  const xm=b.x+b.w/2, ym=b.y+b.h/2, xr=b.x+b.w, yb=b.y+b.h;
  return {nw:[b.x,b.y],n:[xm,b.y],ne:[xr,b.y],e:[xr,ym],se:[xr,yb],s:[xm,yb],sw:[b.x,yb],w:[b.x,ym]};
}
function hitHandle(p){
  if(selected<0)return null;
  const tol=(HANDLE+3)/scale;
  for(const [name,[hx,hy]] of Object.entries(handlePoints(boxes[selected]))){
    if(Math.abs(p.x-hx)<=tol&&Math.abs(p.y-hy)<=tol)return name;
  }
  return null;
}
function hitBox(p){
  for(let i=boxes.length-1;i>=0;i--){const b=boxes[i];if(p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h)return i;}
  return -1;
}
function deleteSelected(){
  if(mode!=="extraction"||selected<0)return;
  boxes.splice(selected,1);selected=-1;drag=null;drawCanvas();markUnsaved();
}

/* ---------- drawing ---------- */
function drawCanvas(){
  const c=$("annotCanvas"),ctx=c.getContext("2d");canvasSetup();
  ctx.drawImage(image,0,0,c.width,c.height);
  boxes.forEach((b,i)=>{
    const sel=i===selected;
    ctx.strokeStyle=sel?"#C9622A":"#2E5C4E";ctx.lineWidth=sel?3:2;
    ctx.fillStyle=sel?"#C9622A22":"#2E5C4E18";
    ctx.fillRect(b.x*scale,b.y*scale,b.w*scale,b.h*scale);ctx.strokeRect(b.x*scale,b.y*scale,b.w*scale,b.h*scale);
    ctx.fillStyle=sel?"#C9622A":"#2E5C4E";ctx.font="bold 12px sans-serif";ctx.fillText(String(i+1),b.x*scale+3,b.y*scale+14);
  });
  // resize handles on the selected box
  if(selected>=0&&boxes[selected]){
    ctx.lineWidth=1.5;ctx.strokeStyle="#C9622A";ctx.fillStyle="#fff";
    for(const [hx,hy] of Object.values(handlePoints(boxes[selected]))){
      ctx.fillRect(hx*scale-HANDLE,hy*scale-HANDLE,HANDLE*2,HANDLE*2);
      ctx.strokeRect(hx*scale-HANDLE,hy*scale-HANDLE,HANDLE*2,HANDLE*2);
    }
  }
  // preview of a box being created
  if(drag&&drag.mode==="create"){
    const a=drag.start,p=drag.current;
    ctx.strokeStyle="#C9622A";ctx.lineWidth=2;ctx.setLineDash([5,4]);
    ctx.strokeRect(a.x*scale,a.y*scale,(p.x-a.x)*scale,(p.y-a.y)*scale);ctx.setLineDash([]);
  }
  $("boxCount").textContent=boxes.length;$("deleteBtn").disabled=selected<0;
}
function pointerPos(e){
  const c=$("annotCanvas"),r=c.getBoundingClientRect();
  return{x:((e.clientX-r.left)*(c.width/r.width))/scale,y:((e.clientY-r.top)*(c.height/r.height))/scale};
}

/* ---------- mouse interaction ---------- */
$("annotCanvas").addEventListener("mousedown",e=>{
  if(mode!=="extraction"||!image.complete)return;
  const p=pointerPos(e);
  const handle=hitHandle(p);
  if(handle){
    drag={mode:"resize",handle,orig:{...boxes[selected]},moved:false};
  }else{
    const hit=hitBox(p);
    if(hit>=0){
      selected=hit;
      drag={mode:"move",start:p,orig:{...boxes[hit]},moved:false};
    }else{
      selected=-1;
      drag={mode:"create",start:p,current:p};
    }
  }
  drawCanvas();
});

window.addEventListener("mousemove",e=>{
  if(mode!=="extraction"||!image.complete)return;
  const c=$("annotCanvas");
  if(!drag){
    if(e.target!==c)return;
    const p=pointerPos(e),h=hitHandle(p);
    const cur={nw:"nwse-resize",se:"nwse-resize",ne:"nesw-resize",sw:"nesw-resize",n:"ns-resize",s:"ns-resize",e:"ew-resize",w:"ew-resize"};
    c.style.cursor=h?cur[h]:hitBox(p)>=0?"move":"crosshair";
    return;
  }
  const p=pointerPos(e),W=image.naturalWidth,H=image.naturalHeight;
  if(drag.mode==="create"){
    drag.current={x:clamp(p.x,0,W),y:clamp(p.y,0,H)};
  }else if(drag.mode==="move"){
    const b=boxes[selected];
    b.x=clamp(drag.orig.x+(p.x-drag.start.x),0,W-b.w);
    b.y=clamp(drag.orig.y+(p.y-drag.start.y),0,H-b.h);
    drag.moved=true;
  }else if(drag.mode==="resize"){
    const o=drag.orig,b=boxes[selected];
    let x1=o.x,y1=o.y,x2=o.x+o.w,y2=o.y+o.h;
    const px=clamp(p.x,0,W),py=clamp(p.y,0,H);
    if(drag.handle.includes("w"))x1=px;
    if(drag.handle.includes("e"))x2=px;
    if(drag.handle.includes("n"))y1=py;
    if(drag.handle.includes("s"))y2=py;
    b.x=Math.min(x1,x2);b.w=Math.abs(x2-x1);
    b.y=Math.min(y1,y2);b.h=Math.abs(y2-y1);
    drag.moved=true;
  }
  drawCanvas();
});

window.addEventListener("mouseup",()=>{
  if(!drag)return;
  if(drag.mode==="create"){
    const a=drag.start,p=drag.current;
    const x=Math.min(a.x,p.x),y=Math.min(a.y,p.y),w=Math.abs(p.x-a.x),h=Math.abs(p.y-a.y);
    if(w*scale>MIN_SIZE&&h*scale>MIN_SIZE){boxes.push({x,y,w,h});selected=boxes.length-1;markUnsaved();}
  }else if(drag.mode==="resize"){
    const b=boxes[selected];
    if(b.w*scale<MIN_SIZE||b.h*scale<MIN_SIZE)Object.assign(b,drag.orig);
    else if(drag.moved)markUnsaved();
  }else if(drag.mode==="move"&&drag.moved){
    markUnsaved();
  }
  drag=null;drawCanvas();
});

$("deleteBtn").onclick=deleteSelected;
document.addEventListener("keydown",e=>{
  if(mode!=="extraction")return;
  const tag=document.activeElement&&document.activeElement.tagName;
  if(tag==="TEXTAREA"||tag==="INPUT")return;
  if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();deleteSelected();}
  else if(e.key==="Escape"){selected=-1;drag=null;if(image.complete)drawCanvas();}
});

/* ---------- save / navigation ---------- */
async function saveCurrent(){
  const filename=currentTask.items[itemIndex];
  if(mode==="extraction") await api(`/api/tasks/${currentTask.id}/annotations`,{method:"POST",body:JSON.stringify({filename,boxes})});
  else {const text=$("transcription").value;await api(`/api/tasks/${currentTask.id}/transcriptions`,{method:"POST",body:JSON.stringify({filename,text})});savedLabels[filename]=text;}
  $("saveStatus").textContent="Saved just now";
}
$("saveBtn").onclick=async()=>{try{await saveCurrent();}catch(e){alert(e.message);}};
$("prevBtn").onclick=async()=>{try{await saveCurrent();itemIndex--;await loadItem();}catch(e){alert(e.message);}};
$("nextBtn").onclick=async()=>{try{await saveCurrent();itemIndex++;await loadItem();}catch(e){alert(e.message);}};
$("cropBtn").onclick=async()=>{try{await saveCurrent();const r=await api(`/api/tasks/${currentTask.id}/make-crops`,{method:"POST",body:"{}"});alert(`${r.crops_created} cropped line image(s) saved to ${r.crop_folder}.\nNow run: python import_cropped_lines.py --lines-per-task 50`);}catch(e){alert(e.message);}};
window.addEventListener("resize",()=>{if(mode==="extraction"&&currentTask&&image.complete)drawCanvas();});
selectType("extraction");loadTasks();