/* Bounded decoding and recovery shared by the conversation and detached viewer. */
(() => {
  function bytes(data) {
    if(typeof Uint8Array.fromBase64==='function')return Uint8Array.fromBase64(data);
    const binary=atob(data),result=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)result[i]=binary.charCodeAt(i);
    return result;
  }

  function create(container,options={}) {
    const canvas=document.createElement('canvas'),image=document.createElement('img'),status=document.createElement('div');
    canvas.className='video-canvas';image.className='video-image';image.alt='Live shared video';status.className='video-status';
    image.decoding='async';
    container.append(canvas,image,status);
    let decoder=null,context=null,session=null,lastSequence=null,needsKey=true,disposed=false,lastRequest=-Infinity;
    let pending=null,timer=null,offset=null,previousStamp=null,jitter=0,hold=0;
    function closeDecoder(){
      const previous=decoder;decoder=null;needsKey=true;
      try{previous?.close();}catch{}
    }
    function showStatus(message){
      const label=options.translate?.(message)??window.OchatI18n?.t(message)??message;
      if(status.dataset.message!==message)status.dataset.message=message;
      if(status.textContent!==label)status.textContent=label;
      if(status.hidden)status.hidden=false;
    }
    function cancelPresentation(){
      clearTimeout(timer);timer=null;
      pending?.frame?.close();pending=null;
    }
    function clear(message='Waiting for video…'){
      cancelPresentation();closeDecoder();
      session=null;lastSequence=null;lastRequest=-Infinity;
      offset=previousStamp=null;jitter=hold=0;
      image.removeAttribute('src');
      if(canvas.width!==1)canvas.width=1;
      if(canvas.height!==1)canvas.height=1;
      canvas.hidden=image.hidden=true;showStatus(message);
    }
    function recover(event,failed=false){
      cancelPresentation();
      // A fresh keyframe can reset prediction without cancelling a working decoder.
      if(failed)closeDecoder();else needsKey=true;
      showStatus('Resuming video…');
      const now=performance.now();
      if(now-lastRequest>=400){lastRequest=now;options.requestKeyframe?.(event);}
    }

    // Source timestamps are in microseconds on the sender's clock. Track only
    // relative arrival variation. No buffering at startup, low fps or steady input.
    function observe(timestamp,fps){
      const stamp=timestamp/1000;
      if(!Number.isFinite(stamp) || !(fps>=24)){
        offset=previousStamp=null;jitter=hold=0;return;
      }
      const arrival=performance.now()-stamp;
      if(offset===null || stamp<=previousStamp || stamp-previousStamp>250 || Math.abs(arrival-offset)>100){
        offset=arrival;jitter=0;
      }
      previousStamp=stamp;
      offset=Math.min(arrival,offset+.025);
      jitter=Math.max(arrival-offset,jitter*.985);
      hold=Math.min(15,480/fps,Math.max(0,jitter-2));
    }
    function displayed(){
      if(!status.hidden)status.hidden=true;
      options.presented?.();
    }
    image.onload=()=>{
      if(disposed||!image.naturalWidth||!image.hasAttribute('src'))return;
      if(image.hidden)image.hidden=false;
      if(!canvas.hidden)canvas.hidden=true;
      displayed();
    };
    image.onerror=()=>{
      if(disposed||!image.hasAttribute('src'))return;
      image.hidden=true;
      showStatus('Resuming video…');
      options.unreadable?.();
    };
    function present(item){
      if(item.frame){
        const frame=item.frame;
        try{
          if(canvas.width!==frame.displayWidth)canvas.width=frame.displayWidth;
          if(canvas.height!==frame.displayHeight)canvas.height=frame.displayHeight;
          context ||= canvas.getContext('2d',{alpha:false});
          context.drawImage(frame,0,0);
          if(canvas.hidden)canvas.hidden=false;
          if(!image.hidden)image.hidden=true;
          displayed();
        }finally{frame.close();}
      }else{
        image.src=item.url;
      }
    }
    function flush(){
      const item=pending;
      pending=null;timer=null;
      if(item)present(item);
    }
    // Never discard an encoded VP8 dependency to catch up. Only replace a
    // decoded picture or independent JPEG that has not reached the screen.
    function schedule(item,timestamp){
      if(pending)cancelPresentation();
      const wait=hold && !document.hidden ? timestamp/1000+offset+hold-performance.now() : 0;
      if(wait>1 && wait<=15){
        pending=item;timer=setTimeout(flush,wait);
      }else present(item);
    }

    function packet(event){
      if(disposed)return;
      if(event.type==='visual_frame'){
        if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(event.data_url)||event.data_url.length>131100)return;
        if(session!==event.session){clear();session=event.session;}
        schedule({url:event.data_url});return;
      }
      const control=event.control,p=control?.profile;
      if(!p||!['jpeg','vp8'].includes(p.codec)||p.width<1||p.height<1||p.width>1920||p.height>1080||typeof event.data!=='string'||event.data.length>699052)return;
      if(session!==control.session){clear();session=control.session;}
      const sequence=event.sequence;
      if(Number.isFinite(sequence)&&lastSequence!==null&&sequence<=lastSequence)return;
      const gap=lastSequence!==null && sequence!==lastSequence+1;
      if(Number.isFinite(sequence))lastSequence=sequence;
      observe(event.timestamp,p.fps);
      if(p.codec==='jpeg'){
        schedule({url:'data:image/jpeg;base64,'+event.data},event.timestamp);return;
      }
      if(!window.VideoDecoder||!window.EncodedVideoChunk){
        showStatus('VP8 decoding is unavailable. Ask the sender to use Compatibility mode.');return;
      }
      const overloaded=decoder?.decodeQueueSize>=3;
      if(!event.key && (gap||needsKey||overloaded)){recover(event);return;}
      if(overloaded)closeDecoder();
      try{
        if(!decoder){
          const identity=session;
          const instance=new VideoDecoder({
            output(frame){
              if(disposed||session!==identity||decoder!==instance||needsKey){frame.close();return;}
              schedule({frame},frame.timestamp);
            },
            error(){if(decoder===instance)recover(event,true);}
          });
          decoder=instance;
          decoder.configure({codec:'vp8',codedWidth:p.width,codedHeight:p.height,optimizeForLatency:true});
        }
        decoder.decode(new EncodedVideoChunk({type:event.key?'key':'delta',timestamp:event.timestamp,data:bytes(event.data)}));
        needsKey=false;
      }catch{recover(event,true);}
    }
    clear();
    return {packet,clear,dispose(){disposed=true;clear('Sharing ended.');container.replaceChildren();}};
  }
  window.OchatVideoRenderer=Object.freeze({create});
})();
