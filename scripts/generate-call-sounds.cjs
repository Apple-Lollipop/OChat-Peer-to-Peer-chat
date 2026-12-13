/* Rebuild Ochat's original 16 kHz, signed 16-bit mono call cues.
   Optional WAV files are for listening tests, never required at runtime. */
const fs = require('node:fs');
const path = require('node:path');
const rate = 16000, tau = 2 * Math.PI;
const assets = path.resolve(__dirname, '../crates/ochat-core/assets');
const demo = path.resolve(__dirname, '../releases/reports/call-sounds');
const voices = {
  // Start, pitch, duration and relative level of each strike.
  'voice-join': [[0, 493.88, .202, .85], [.092, 739.99, .252, 1]],
  'voice-leave': [[0, 587.33, .183, .8], [.104, 392, .267, 1]],
  'screen-share': [[0, 554.37, .290, .83], [.079, 659.25, .287, .78], [.165, 987.77, .292, .86]]
};
function wav(samples) {
  const size = samples.length, h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(size + 36, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36);
  h.writeUInt32LE(size, 40);
  return Buffer.concat([h, samples]);
}
for (const [name, notes] of Object.entries(voices)) {
  const screen = name === 'screen-share';
  const sound = new Float64Array(Math.ceil(rate * Math.max(...notes.map(([start,,duration])=>start+duration))));
  for (const [start, pitch, length, gain] of notes) {
    for (let i=0; i<Math.floor(length*rate); i++) {
      const t=i/rate, phase=tau*pitch*t;
      const envelope=Math.sin(Math.min(1,t/.009)*Math.PI/2)**2 *
        Math.exp(-3.65*t/length)*Math.min(1,(length-t)/.043)**2;
      const body=Math.sin(phase+.22*(1-Math.exp(-65*t))) + .12*Math.sin(2.004*phase)*Math.exp(-18*t);
      const overtone=(screen ? .20 : .09)*Math.sin(3.01*phase)*Math.exp(-24*t);
      sound[Math.round(start*rate)+i]+=gain*envelope*(body+overtone);
    }
  }
  const peak=Math.max(...sound.map(Math.abs));
  const rms=Math.sqrt(sound.reduce((sum,v)=>sum+v*v,0)/sound.length);
  const gain=Math.min(.28/peak,.059/rms);
  const data=Buffer.alloc(sound.length*2);
  sound.forEach((v,i)=>data.writeInt16LE(Math.round(v*gain*32767),i*2));
  fs.writeFileSync(path.join(assets,name+'.pcm'),data);
  if(process.argv.includes('--wav')){
    fs.mkdirSync(demo,{recursive:true});
    fs.writeFileSync(path.join(demo,name+'.wav'),wav(data));
  }
  const db=v=>(20*Math.log10(v*gain)).toFixed(1);
  console.log(name,Math.round(sound.length*1000/rate)+' ms','peak',db(peak),'RMS',db(rms),'dBFS');
}
