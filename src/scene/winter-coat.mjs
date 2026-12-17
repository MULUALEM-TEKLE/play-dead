import * as T from 'three';
import { makeRng } from './valley-geo.mjs';

// Each loop has a dark valley and two strands. A tiny jacquard star
// repeats over the ribs so it follows the cloth when the wearer inhales.
function wool() {
  const rand = makeRng(758);
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const g = c.getContext('2d');
  g.fillStyle = '#572b29';
  g.fillRect(0,0,c.width,c.height);
  for (let j=-1;j<=32;j++) {
    for (let i=-1;i<=32;i++) {
      const x = Math.abs((i+16)%16-8), y = Math.abs((j+16)%32-16);
      const star = (x+y<7 && (x===y || x===0 || y===0)) ||
        (x+y===5 && x*y>0) || (x+y===6 && Math.min(x,y)===2);
      const cream = star || y===8 || y===11 || (y===9 && i%2===0) || (y===10 && i%2!==0);
      for (const side of [-1,1]) {
        const color = cream ? [255,227,176] : y>6 && y<13 ? [48,78,94] : [188,68,37];
        const shade = 0.87 + 0.16*rand();
        const yarn = value => 'rgb('+color.map(n=>Math.round(n*shade*value)).join(',')+')';
        g.save();
        g.translate(i*16+side*3.75,j*12);
        g.rotate(side*0.42);
        g.fillStyle = yarn(0.6);
        g.beginPath();
        g.ellipse(0,0,4.35,8.5,0,0,2*Math.PI);
        g.fill();
        for (let h=-3;h<=3;h++) {
          g.strokeStyle = yarn((1.1 - Math.abs(h+0.65)*0.109)*(0.84+rand()*0.26));
          g.beginPath();
          g.moveTo(h+0.7,-6.8);
          g.quadraticCurveTo(h-0.8,-1,h+0.2,6.6);
          g.stroke();
        }
        g.restore();
      }
    }
  }
  const texture = new T.CanvasTexture(c);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function buildCoat(scene, resources) {
  const coat = new T.Group();
  coat.rotation.y = -0.73;
  coat.position.set(0.13,0,0.875);
  scene.add(coat);
  const map = wool();
  const knit = new T.MeshStandardMaterial({map,bumpMap:map,bumpScale:0.00072,roughness:0.97});
  const shell = new T.MeshStandardMaterial({color:'#315466',roughness:0.74,side:T.DoubleSide});
  const binding = new T.MeshStandardMaterial({color:'#182a35',roughness:0.86,side:T.DoubleSide});
  const zip = new T.MeshStandardMaterial({color:'#bc9567',metalness:0.62,roughness:0.42});
  resources.push(knit,map,shell,binding,zip);
  function add(geo,mat) {
    resources.push(geo);
    const part = new T.Mesh(geo,mat);
    // The low sun throws this shadow behind the fixed eye.
    part.receiveShadow = true;
    coat.add(part);
    return part;
  }
  function drape(rows,cols,fn,mat,repeat) {
    const geo = new T.PlaneGeometry(1,1,cols,rows);
    const {position,uv} = geo.attributes;
    for (let i=0;i<position.count;i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const p = fn(u,v);
      position.setXYZ(i,p.x,p.y,p.z);
      uv.setXY(i,u*repeat[0],v*repeat[1]);
    }
    geo.computeVertexNormals();
    add(geo,mat);
  }
  const {sin,exp,PI} = Math;
  const gauss = n => exp(-n*n);
  // Upper torso with a turned rib at the neck and loose diagonal folds.
  function chest(u,v) {
    const x = (u-0.5)*0.45;
    const z = 0.20-0.76*v;
    const neck = 0.135-1.6*x*x+0.006*sin(x*31);
    const roll = 0.018*gauss((z-neck)/0.029) - 0.022*gauss((z-neck+0.046)/0.017);
    const folds = 0.004*sin(57*z+14*x+sin(25*x)) + 0.003*sin(67*x-34*z);
    const y = 0.165-1.45*x*x+roll+folds-0.07*Math.max(0,-z)-0.07*T.MathUtils.smoothstep(z,neck+0.01,neck+0.09);
    return new T.Vector3(x,y,z);
  }
  drape(108,96,chest,knit,[3.2,6]);
  for (const side of [-1,1]) {
    const lining = (u,v) => {
      const z = 0.20-0.82*v;
      const seam = 0.034+0.068*T.MathUtils.smoothstep(z,-0.23,0.17)+0.011*sin(21*z+side);
      const x = seam + u*(0.288-seam);
      const ridge = 0.023*gauss((u-0.16)/0.14);
      const crease = 51*z-2.8*u+sin(7*u+side)+side;
      // Quilted baffles gather along the sleeves. The bound zip tape
      // holds the inner edge nearly straight, with a much gentler bend.
      const quilt = (0.008*sin(crease) - 0.013*gauss(3.5*sin(0.5*crease))
        + 0.002*sin(119*z+u*16))*T.MathUtils.smoothstep(u,0,0.27);
      const collar = 0.026*gauss((z-0.13)/0.07);
      const y = 0.181-1.80*x*x+quilt+ridge+collar+0.005*sin(z*31+side)
        -0.05*Math.abs(z)-0.078*T.MathUtils.smoothstep(z,0.125,0.2);
      return new T.Vector3(side*x,y,z);
    };
    drape(134,42,lining,shell,[1,1]);
    drape(120,4,(u,v)=>{
      const p = lining(0,v);
      p.y -= 0.055*u;
      p.x += side*u*0.017;
      return p;
    },binding,[1,1]);
    const pts = Array.from({length:112},(_,i)=>lining(0,i/111));
    const curve = new T.CatmullRomCurve3(pts);
    add(new T.TubeGeometry(curve,160,0.0045,8,false),binding);
    const tooth = new T.BoxGeometry(0.004,0.0025,0.0016);
    resources.push(tooth);
    const count = 192;
    const teeth = new T.InstancedMesh(tooth,zip,count);
    const at = new T.Object3D();
    for(let i=0;i<count;i++) {
      at.position.copy(curve.getPointAt(i/count));
      at.position.x -= side*0.0038;
      at.position.y += 0.0017;
      at.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),curve.getTangentAt(i/count));
      at.updateMatrix();
      teeth.setMatrixAt(i,at.matrix);
    }
    coat.add(teeth);
    const sleeve = add(new T.CapsuleGeometry(0.093,0.53,12,24),shell);
    sleeve.rotation.x = PI/2;
    sleeve.position.set(side*0.26,0.023,-0.244);
  }
  return coat;
}
