// A random open world: no road, no centre line, no checkpoints. Just terrain,
// trees, rocks, ponds, a fence around the edge and a sequence of goals to
// reach. The kart keeps the original FlyKart steering, throttle, brake and
// reverse dynamics; only the surroundings change.
import {validateGoalRewards,noseArrivalBonus,goalTimeBonus,type GoalRewards} from './goal-rewards';
import { SonarSurface } from '../sonar-surfaces';
import { Action, STEP, clamp, wrapAngle } from "../../core";
import { mulberry32, Random } from "../rng";
import { OBJECT_KINDS, solids, contact, movable, floorItem, blocked, type PropPart } from './objects';

export const WORLD_HALF = 460;
export const KART_RADIUS = 8;
/** The visible 24 × 14 px chassis; the perimeter wall's inner face is 1.5 px in. */
export const KART_HALF_LENGTH=12,KART_HALF_WIDTH=7,FENCE_HALF_THICKNESS=1.5;
export const GOAL_RADIUS = 24;
export type GoalPreset = 'standard' | 'near' | 'far' | 'random' | 'pair';
export type GoalPoint = { x: number; y: number };
export function validateGoalRadius(value:unknown):number {
  if(value===undefined)return GOAL_RADIUS;
  if(typeof value!=='number'||!Number.isFinite(value)||value<4||value>GOAL_RADIUS)throw Error('Arrival radius must fit inside the yellow area (4.4–26.4 cm).');
  return value;
}
export type GoalCount = number | 'random';
export function validateGoalCount(value:unknown):GoalCount|undefined {
  if(value===undefined)return undefined;
  if(value==='random'||typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=6)return value;
  throw Error('Target count must be 1–6 or random.');
}
export const SECTORS = 9;
/** The camera and the clearance sectors look this far to each side of the heading. */
export const SECTOR_SPAN = (50 * Math.PI) / 180;
export const SECTOR_RANGE = 220;

export type Surface = "grass" | "sand" | "mud" | "water" | "asphalt" | "pavement" | "parquet" | "tile" | "carpet";
/** A compound prop (`kind: "prop"`) carries its own `parts`; `radius` is then its bounding radius and `height` its tallest part. */
export type Obstacle = { x: number; y: number; radius: number; kind: typeof OBJECT_KINDS[number]; height: number; tone: number; clearance?:number;sonarSurface?:SonarSurface;parts?:PropPart[];label?:string;walk?:Walk };
/** A thing that moves by itself (a dog, a person): back and forth between two points at `speed` px/s, resting `rest` seconds at each end. `s` is where it is, 0..2. */
export type Walk = { x0: number; y0: number; x1: number; y1: number; speed: number; rest: number; s: number; waiting: number };
export type Patch = { x: number; y: number; radius: number; kind: Exclude<Surface, "grass"> };
/** A rectangular floor area (a room's parquet, a pavement strip). Later zones paint over earlier ones; patches paint over zones. */
export type Zone = { x0: number; y0: number; x1: number; y1: number; kind: Surface };
export type WorldDef = {
  seed: number; half: number; obstacles: Obstacle[]; patches: Patch[];
  /** Floor outside every zone and patch. Omitted means grass, as in the original open world. */
  base?: Surface;
  zones?: Zone[];
  /** What the perimeter looks like to the camera: the striped fence of the field, a plain wall, or a kerb. */
  boundary?: "fence" | "wall" | "kerb";
  name?: string;
};

/** How cluttered the world is, from 0 (a few trees) to 1 (a thicket with ponds). */
export function generateWorld(seed: number, density = 0.6): WorldDef {
  const random = mulberry32(seed * 6151 + 29);
  const half = WORLD_HALF;
  const obstacles: Obstacle[] = []; const patches: Patch[] = [];
  const free = (x: number, y: number, radius: number): boolean => Math.hypot(x, y) > 70 + radius && obstacles.every((o) => Math.hypot(o.x - x, o.y - y) > o.radius + radius + 14) && patches.every((p) => Math.hypot(p.x - x, p.y - y) > p.radius * 0.6 + radius);
  const place = (count: number, radiusRange: [number, number], make: (x: number, y: number, r: number) => void): void => {
    for (let i = 0, tries = 0; i < count && tries < count * 30; tries += 1) {
      const r = radiusRange[0] + random() * (radiusRange[1] - radiusRange[0]);
      const x = (random() * 2 - 1) * (half - 40), y = (random() * 2 - 1) * (half - 40);
      if (free(x, y, r)) { make(x, y, r); i += 1; }
    }
  };
  const scale = 0.35 + density * 0.9;
  place(Math.round((3 + random() * 3) * (0.5 + density)), [28, 60], (x, y, radius) => patches.push({ x, y, radius, kind: "water" }));
  place(Math.round((4 + random() * 4) * scale), [30, 70], (x, y, radius) => patches.push({ x, y, radius, kind: "sand" }));
  place(Math.round((3 + random() * 3) * scale), [24, 55], (x, y, radius) => patches.push({ x, y, radius, kind: "mud" }));
  place(Math.round((38 + random() * 26) * scale), [5, 7.5], (x, y, radius) => obstacles.push({ x, y, radius, kind: "tree", height: 20 + random() * 16, tone: random() }));
  place(Math.round((14 + random() * 12) * scale), [8, 15], (x, y, radius) => obstacles.push({ x, y, radius, kind: "rock", height: 8 + radius * 0.6, tone: random() }));
  return { seed, half, obstacles, patches };
}

export function surfaceAt(world: WorldDef, x: number, y: number): Surface {
  let result: Surface = world.base ?? "grass";
  if (world.zones) for (const zone of world.zones) if (x >= zone.x0 && x <= zone.x1 && y >= zone.y0 && y <= zone.y1) result = zone.kind;
  for (const patch of world.patches) {
    const d = Math.hypot(x - patch.x, y - patch.y);
    if (d < patch.radius) { if (patch.kind === "water") return "water"; result = patch.kind; }
  }
  return result;
}

/** The surface under a point as one number the camera can be asked for. */
export const SURFACE_VALUE: Record<Surface, number> = { grass: 0.5, sand: -0.2, mud: -0.7, water: -1, asphalt: 0.55, pavement: 0.5, parquet: 0.45, tile: 0.4, carpet: 0.3 };
/** Traction for steering and the fraction of speed lost each tick. Grass, sand and mud keep the original FlyKart numbers. */
export const SURFACE_PHYSICS: Record<Surface, { grip: number; drag: number }> = {
  grass: { grip: 1, drag: 0 }, sand: { grip: 0.78, drag: 0.012 }, mud: { grip: 0.6, drag: 0.045 }, water: { grip: 1, drag: 0 },
  asphalt: { grip: 1.04, drag: 0 }, pavement: { grip: 1.02, drag: 0 }, parquet: { grip: 0.94, drag: 0 }, tile: { grip: 0.88, drag: 0 }, carpet: { grip: 1, drag: 0.02 },
};

/**
 * Distance from (x, y) along `angle` to the first thing that would stop a kart:
 * an obstacle (grown by the kart's radius), the edge of a pond, or the fence.
 */
export function castRay(world: WorldDef, x: number, y: number, angle: number, maxRange: number): number {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  let best = maxRange;
  const circle = (cx: number, cy: number, radius: number): void => {
    const fx = cx - x, fy = cy - y; const along = fx * dx + fy * dy;
    if (along < -radius) return;
    const d2 = fx * fx + fy * fy - along * along; const r2 = radius * radius;
    if (d2 > r2) return;
    const reach = along - Math.sqrt(r2 - d2);
    if (reach > 0 && reach < best) best = reach; else if (reach <= 0 && along > 0 && fx * fx + fy * fy < r2) best = 0;
  };
  for (const o of world.obstacles) for(const b of solids(o)) {
    if(b.halfLength===undefined)circle(b.x,b.y,b.radius+KART_RADIUS);
    else {
      // Minkowski sum: two rectangular strips plus the four rounded corners, in the box's own frame.
      const h=b.heading??0,c=h?Math.cos(h):1,s=h?Math.sin(h):0;
      const rx=x-b.x,ry=y-b.y,ox=h?rx*c+ry*s:rx,oy=h?-rx*s+ry*c:ry,ldx=h?dx*c+dy*s:dx,ldy=h?-dx*s+dy*c:dy;
      const box=(hx:number,hy:number)=>{
        let lo=0,hi=best;
        for(const [at,dir,size] of [[ox,ldx,hx],[oy,ldy,hy]]){
          if(Math.abs(dir)<1e-9){if(Math.abs(at)>size)return;}else{const a=(-size-at)/dir,e=(size-at)/dir;lo=Math.max(lo,Math.min(a,e));hi=Math.min(hi,Math.max(a,e));}
        }
        if(lo<=hi)best=Math.min(best,lo);
      };
      box(b.halfLength+KART_RADIUS,b.halfWidth!);box(b.halfLength,b.halfWidth!+KART_RADIUS);
      for(const sx of [-1,1])for(const sy of [-1,1]){const lx=sx*b.halfLength,ly=sy*b.halfWidth!;circle(b.x+(h?lx*c-ly*s:lx),b.y+(h?lx*s+ly*c:ly),KART_RADIUS);}
    }
  }
  for (const p of world.patches) if (p.kind === "water") circle(p.x, p.y, p.radius + 2);
  const limit = world.half - KART_RADIUS;
  if (dx > 1e-9) best = Math.min(best, Math.max(0, (limit - x) / dx)); else if (dx < -1e-9) best = Math.min(best, Math.max(0, (-limit - x) / dx));
  if (dy > 1e-9) best = Math.min(best, Math.max(0, (limit - y) / dy)); else if (dy < -1e-9) best = Math.min(best, Math.max(0, (-limit - y) / dy));
  return best;
}

/** Centres of the clearance sectors, relative to the heading (left negative). */
export const SECTOR_ANGLES: number[] = Array.from({ length: SECTORS }, (_, k) => -SECTOR_SPAN + ((k + 0.5) / SECTORS) * 2 * SECTOR_SPAN);

/** How blocked each sector is, 0 (nothing within range) to 1 (touching). */
export function clearanceScan(world: WorldDef, x: number, y: number, heading: number, out: number[] = new Array(SECTORS).fill(0)): number[] {
  const width = (2 * SECTOR_SPAN) / SECTORS;
  for (let k = 0; k < SECTORS; k += 1) {
    let nearest = SECTOR_RANGE;
    for (const offset of [-0.32, 0, 0.32]) nearest = Math.min(nearest, castRay(world, x, y, heading + SECTOR_ANGLES[k] + offset * width, SECTOR_RANGE));
    out[k] = 1 - nearest / SECTOR_RANGE;
  }
  return out;
}

/**
 * What a real drivetrain does that the ideal simulator does not: motors that need a minimum duty to turn, a
 * left and a right side that are not identical, a battery that sags, a driver chip with latency and a rough floor.
 * Applied between the controller's command and the physics; every field at its neutral value gives the original behaviour.
 */
/**
 * The robot being built, as the simulator drives it when a plant carries it: left and right wheel pairs (it steers by their
 * difference and can spin on the spot) and a rectangular body whose corners catch. 1 px = 1.1 cm: 26 x 17 cm, wheels 14.3 cm
 * apart. The speed is a guess of about 33 cm/s under load (the 180 rpm motors would give 43 at best); trials vary it widely and
 * the calibration routine measures the real one.
 */
export type Chassis = { vmax: number; track: number; turnGain: number; turnGrip: number; halfLength: number; halfWidth: number };
export const CAR_CHASSIS: Chassis = { vmax: 30, track: 13, turnGain: 0.55, turnGrip: 0.72, halfLength: 11.8, halfWidth: 7.7 };
export type PlantSpec = {
  /** Absent: the original round kart that steers like a car. */
  chassis?: Chassis;
  steerGain: number; steerBias: number; powerScale: number; brakeScale: number;
  /** Throttle (0..1) below which the motors do not turn at all. */
  deadband: number;
  /** Fraction of the gap between commanded and delivered drive that is NOT closed each tick (0 = instant). */
  motorLag: number;
  delayTicks: number;
  gripScale: number; dragScale: number;
  /** How fast this body turns for a given wheel command (a different wheel spacing or weight); 1 or absent = the nominal body. */
  turnScale?: number;
};
export const IDEAL_PLANT: PlantSpec = { steerGain: 1, steerBias: 0, powerScale: 1, brakeScale: 1, deadband: 0, motorLag: 0, delayTicks: 0, gripScale: 1, dragScale: 1 };

export type WorldKart = {
  x: number; y: number; heading: number; speed: number; steering: number;
  action: Action; yaw: number;
};

export type WorldStatus = {noseReward:number;timeBonusTicks:number; goals: number; collisions: number; pain:number; crashed: boolean; crashReason?: string; stopReason?:string; ticks: number; score: number; distanceToGoal: number; goalX: number; goalY: number; timedOut: boolean };

/** One run in an open world. Pure simulation: no camera, no network. */
export class WorldSim {
  readonly world: WorldDef;
  readonly kart: WorldKart = { x: 0, y: 0, heading: 0, speed: 0, steering: 0, action: { steer: 0, throttle: 0, brake: 0, reverse: 0 }, yaw: 0 };
  readonly status: WorldStatus;
  private readonly random: Random;
  private cooldown = 0;
  readonly maxTicks: number;
  private goalTarget: number;
  get goalLimit():number { return this.goalTarget; }
  private deadline: number;
  private collectionBase=0;
  get deadlineTicks():number{return this.deadline;}
  readonly goalRewards:GoalRewards;
  arrivalEnabled=true;
  private readonly recentGoals:GoalPoint[]=[];
  readonly goalPreset: GoalPreset;
  readonly goals: GoalPoint[] = [];
  readonly hiddenGoalAngle: number;
  private targetBatchCount:number;
  get targetCount():number { return this.targetBatchCount; }
  private readonly goalCount:GoalCount|undefined;
  readonly goalRadius:number;
  surface: Surface = "grass";
  /** Drivetrain imperfections; null is the ideal original kart. */
  readonly plant: PlantSpec | null;
  private readonly commandQueue: Action[] = [];
  private motorThrottle = 0; private motorReverse = 0;
  private wheelLeft = 0; private wheelRight = 0;

  constructor(seed: number, options: { plant?: PlantSpec | null; goalRewards?:GoalRewards; density?: number; maxTicks?: number; world?:WorldDef; start?:{x:number;y:number;heading:number}; goal?:GoalPoint; goals?:GoalPoint[]; goalPreset?:GoalPreset; goalCount?:GoalCount; goalRadius?:number; goalLimit?:number; hiddenGoalAngle?:number } = {}) {
    this.world = options.world ? structuredClone(options.world) : generateWorld(seed, options.density ?? 0.6);
    this.goalRewards=validateGoalRewards(options.goalRewards);
    this.goalPreset=options.goalPreset??'standard';
    this.goalRadius=validateGoalRadius(options.goalRadius);
    this.hiddenGoalAngle=options.hiddenGoalAngle??0;
    if(!Number.isFinite(this.hiddenGoalAngle)||this.hiddenGoalAngle<0||this.hiddenGoalAngle>=Math.PI)throw Error('Invalid hidden goal angle.');
    this.random = mulberry32(seed * 977 + 5);
    this.plant = options.plant ?? null;
    const count=validateGoalCount(options.goalCount);
    this.goalCount=count;
    this.targetBatchCount=count==='random'?1+Math.floor(this.random()*6):count??(this.goalPreset==='pair'?2:1);
    this.goalTarget=options.goalLimit??(count!==undefined?options.goals?.length??this.targetCount:Infinity);
    this.maxTicks = options.maxTicks ?? 2400;
    this.deadline=this.maxTicks;
    if(this.goalRewards.adaptiveTime&&!Number.isFinite(this.goalTarget))this.goalTarget=this.targetCount;
    this.kart.heading = (this.random() * 2 - 1) * Math.PI;
    this.status = { noseReward:0,timeBonusTicks:0,goals: 0, collisions: 0, pain:0, crashed: false, ticks: 0, score: 0, distanceToGoal: 0, goalX: 0, goalY: 0, timedOut: false };
    if(options.start)Object.assign(this.kart,options.start);
    // Retain legacy scene imports, but settle old radius-only contact poses so
    // their front-mounted sonar never starts on the far side of the fence.
    const limits=this.fenceLimits();
    this.kart.x=clamp(this.kart.x,-limits.x,limits.x);this.kart.y=clamp(this.kart.y,-limits.y,limits.y);
    if(options.goals?.length || options.goal){this.goals.push(...structuredClone(options.goals??[options.goal!]));this.selectGoal();}else if(!this.nextGoal())throw Error('No clear targets at this distance or count. Choose fewer dots, a nearer goal preset or a clearer map.');
  }

  private fenceLimits():{x:number;y:number}{
    const c=Math.abs(Math.cos(this.kart.heading)),s=Math.abs(Math.sin(this.kart.heading)),face=this.world.half-FENCE_HALF_THICKNESS;
    return{x:face-KART_HALF_LENGTH*c-KART_HALF_WIDTH*s,y:face-KART_HALF_LENGTH*s-KART_HALF_WIDTH*c};
  }

  get done(): boolean { return this.status.crashed || this.status.timedOut || Boolean(this.status.stopReason) || this.status.goals>=this.goalLimit; }

  /** Live target continuation; training never calls this method. */
  renewSearchTarget(count?:number):boolean {
    if(count!==undefined&&(!Number.isInteger(count)||count<1||count>6))throw Error('Visual search sequence must contain 1–6 goals.');
    if(this.status.crashed||this.status.timedOut||this.status.stopReason)return false;
    this.goals.forEach(g=>this.rememberGoal(g));
    if(this.goalCount==='random')this.targetBatchCount=1+Math.floor(this.random()*6);
    this.collectionBase=this.status.goals;
    this.goalTarget=this.status.goals+(count??this.targetCount);
    if(!this.nextGoal(false)){this.status.stopReason='Search complete; no clear new target fits this preset. Choose nearer dots or a clearer map.';return false;}
    this.deadline=this.status.ticks+this.maxTicks;
    return true;
  }
  /** Confirmed RGB sightings use this only in a bounded visual multi-target trial. */
  collectSighting():boolean {
    if(this.done||!this.goals.length)return false;
    this.collectGoal(0,0);return true;
  }
  private collectGoal(index:number,noseBonus:number):void {
    const status=this.status;
    status.goals++;status.score+=100+noseBonus;status.noseReward+=noseBonus;
    const bonus=goalTimeBonus(this.goalRewards,status.goals-this.collectionBase,this.goalLimit-this.collectionBase);
    this.deadline+=bonus;status.timeBonusTicks+=bonus;
    this.rememberGoal(this.goals[index]);this.goals.splice(index,1);
    if(status.goals<this.goalLimit){if(this.goals.length)this.selectGoal();else if(!this.nextGoal())status.stopReason='Target collected; no clear next target fits this preset. Choose fewer or nearer dots, or shuffle targets.';}
  }
  private rememberGoal(g:GoalPoint):void { this.recentGoals.push({...g});if(this.recentGoals.length>8)this.recentGoals.shift(); }

  private nextGoal(requireHidden=true): boolean {
    const { world, kart } = this;
    this.goals.length=0;
    const [near,far]=this.goalPreset==='near'?[Math.min(90,world.half*.3),Math.min(170,world.half*.9)]:this.goalPreset==='far'?[world.half*.7,world.half*1.35]:this.goalPreset==='random'?[60,world.half*1.7]:this.goalPreset==='pair'?[Math.min(160,world.half*.4),world.half*1.2]:[Math.min(170,world.half*.4),Math.min(390,world.half*1.2)];
    for (let attempt = 0; attempt < 480; attempt += 1) {
      let angle = this.random() * Math.PI * 2, distance = near + this.random() * (far-near);
      // Random placement samples the whole usable floor, rather than an annulus
      // around the robot. The seed still makes comparisons between ghosts fair.
      if(this.goalPreset==='random'){
        const x=(this.random()*2-1)*(world.half-32),y=(this.random()*2-1)*(world.half-32);
        angle=Math.atan2(y-kart.y,x-kart.x);distance=Math.hypot(x-kart.x,y-kart.y);
        if(distance<Math.min(60,world.half*.3))continue;
      }
      if(requireHidden&&this.hiddenGoalAngle&&Math.abs(wrapAngle(angle-kart.heading))<this.hiddenGoalAngle)continue;
      const x = kart.x + Math.cos(angle) * distance, y = kart.y + Math.sin(angle) * distance;
      if (Math.abs(x) > world.half - (this.goalPreset==='random'?32:50) || Math.abs(y) > world.half - (this.goalPreset==='random'?32:50)) continue;
      if (blocked(world,x,y,26)) continue;
      if (world.patches.some((p) => Math.hypot(p.x - x, p.y - y) < p.radius + 18 && p.kind === "water")) continue;
      if(this.goals.some(g=>Math.hypot(g.x-x,g.y-y)<Math.min(90,world.half*.45)))continue;
      if(this.recentGoals.some(g=>Math.hypot(g.x-x,g.y-y)<Math.min(90,world.half*.3)))continue;
      this.goals.push({x,y});
      if(this.goals.length===this.targetCount){this.selectGoal();return true;}
    }
    this.goals.length=0;return false;
  }

  private selectGoal():void {
    // The compass addresses the nearer remaining target; either dot may be collected first.
    this.goals.sort((a,b)=>Math.hypot(a.x-this.kart.x,a.y-this.kart.y)-Math.hypot(b.x-this.kart.x,b.y-this.kart.y));
    const goal=this.goals[0];if(!goal)return;
    this.status.goalX=goal.x;this.status.goalY=goal.y;this.status.distanceToGoal=Math.hypot(goal.x-this.kart.x,goal.y-this.kart.y);
  }

  /** Bearing and closeness of the goal as the controller receives them. */
  mission(out: number[] = [0, 0]): number[] {
    const { kart, status } = this;
    out[0] = wrapAngle(Math.atan2(status.goalY - kart.y, status.goalX - kart.x) - kart.heading) / Math.PI;
    out[1] = 1 - Math.min(400, Math.hypot(status.goalX - kart.x, status.goalY - kart.y)) / 400;
    return out;
  }

  private throughPlant(command: Action, plant: PlantSpec): Action {
    this.commandQueue.push(command);
    const delayed = this.commandQueue.length > plant.delayTicks ? this.commandQueue.shift()! : { steer: 0, throttle: 0, brake: 0, reverse: 0 };
    const drive = (raw: number): number => { const v = clamp(raw, 0, 1); return v < plant.deadband ? 0 : (v - plant.deadband) / (1 - plant.deadband); };
    const keep = clamp(plant.motorLag, 0, 0.95);
    this.motorThrottle += (drive(delayed.throttle) * plant.powerScale - this.motorThrottle) * (1 - keep);
    this.motorReverse += (drive(delayed.reverse ?? 0) * plant.powerScale - this.motorReverse) * (1 - keep);
    return { steer: clamp(delayed.steer * plant.steerGain + plant.steerBias, -1, 1), throttle: this.motorThrottle, brake: clamp(delayed.brake * plant.brakeScale, 0, 1), reverse: this.motorReverse };
  }

  /** One tick of the rectangular, two-sided-drive car: wheel speeds, motion, and what its footprint runs into. */
  private stepChassis(command: Action, plant: PlantSpec, c: Chassis, grip: number, drag: number): void {
    const { kart, status, world } = this;
    this.commandQueue.push(command);
    const d = this.commandQueue.length > plant.delayTicks ? this.commandQueue.shift()! : { steer: 0, throttle: 0, brake: 0, reverse: 0 };
    const brake = clamp(d.brake, 0, 1), drive = (clamp(d.throttle, 0, 1) - clamp(d.reverse ?? 0, 0, 1)) * (1 - brake), pivot = clamp(d.pivot ?? 0, -1, 1);
    // The kart's convention is kept: with drive negative the same steering swings the other way.
    const turn = clamp(d.steer * plant.steerGain, -1, 1) * c.turnGain * drive;
    const left = pivot ? pivot : clamp(drive + turn, -1, 1), right = pivot ? -pivot : clamp(drive - turn, -1, 1);
    const duty = (u: number): number => { const a = Math.abs(u); return a <= plant.deadband ? 0 : Math.sign(u) * (a - plant.deadband) / (1 - plant.deadband); };
    // Unequal motors pull to one side (steerBias).
    const targetLeft = duty(left) * c.vmax * plant.powerScale * (1 + 0.25 * plant.steerBias), targetRight = duty(right) * c.vmax * plant.powerScale * (1 - 0.25 * plant.steerBias);
    const keep = brake > 0.5 ? 0.6 : Math.max(Math.exp(-STEP / 0.16), clamp(plant.motorLag, 0, 0.95));
    this.wheelLeft += (targetLeft - this.wheelLeft) * (1 - keep); this.wheelRight += (targetRight - this.wheelRight) * (1 - keep);
    let v = (this.wheelLeft + this.wheelRight) / 2 * (1 - Math.min(0.5, 6 * drag * plant.dragScale));
    if (world.obstacles.some(o => floorItem(o) && Math.hypot(kart.x - o.x, kart.y - o.y) < o.radius)) v *= 0.8;
    const yaw = (this.wheelLeft - this.wheelRight) / c.track * c.turnGrip * grip * (plant.turnScale ?? 1);
    const half = c.halfLength - c.halfWidth;
    type Touch = { nx: number; ny: number; depth: number; o?: WorldDef['obstacles'][number] };
    const touching = (x: number, y: number, h: number): Touch | null => {
      const cos = Math.cos(h), sin = Math.sin(h), face = world.half - FENCE_HALF_THICKNESS - c.halfWidth;
      for (const off of [half, 0, -half]) {
        const px = x + cos * off, py = y + sin * off;
        if (Math.abs(px) > face) return { nx: -Math.sign(px), ny: 0, depth: Math.abs(px) - face };
        if (Math.abs(py) > face) return { nx: 0, ny: -Math.sign(py), depth: Math.abs(py) - face };
        for (const o of world.obstacles) {
          if (o.parts && Math.hypot(px - o.x, py - o.y) > o.radius + c.halfWidth + 2) continue;
          for (const b of solids(o)) { const hit = contact(b, px, py, c.halfWidth); if (hit) return { nx: hit.nx, ny: hit.ny, depth: hit.depth, o }; }
        }
      }
      return null;
    };
    // Something walked or was pushed into the car, or it started overlapping: move out first.
    for (let i = 0; i < 4; i += 1) { const t = touching(kart.x, kart.y, kart.heading); if (!t) break; kart.x += t.nx * (t.depth + 0.1); kart.y += t.ny * (t.depth + 0.1); }
    const x = kart.x, y = kart.y, h = kart.heading, h1 = h + yaw * STEP;
    const dx = Math.cos(h + yaw * STEP / 2) * v * STEP, dy = Math.sin(h + yaw * STEP / 2) * v * STEP;
    const first = touching(x + dx, y + dy, h1);
    let pose = { x: x + dx, y: y + dy, h: h1 }, hit = false, pain = 0;
    if (first) {
      hit = true;
      const closing = Math.max(0, -(dx * first.nx + dy * first.ny) / STEP);
      if (first.o && movable(first.o)) {
        const push = Math.min(first.depth + 0.3, Math.abs(v) * STEP * 0.65), ox = first.o.x - first.nx * push, oy = first.o.y - first.ny * push;
        if (push > 0 && !blocked(world, ox, oy, first.o.radius, first.o) && surfaceAt(world, ox, oy) !== 'water') { first.o.x = ox; first.o.y = oy; }
        pain = 0.3 * (0.05 + 0.95 * (closing / 90) ** 2);
      } else pain = 0.05 + 0.95 * (closing / 90) ** 2;
      // Slide along what it met, then without turning, then only turn, and failing all that stay: a caught corner.
      const into = Math.min(0, dx * first.nx + dy * first.ny), sx = dx - into * first.nx, sy = dy - into * first.ny;
      pose = [{ x: x + sx, y: y + sy, h: h1 }, { x: x + sx, y: y + sy, h }, { x, y, h: h1 }].find(p => !touching(p.x, p.y, p.h)) ?? { x, y, h };
    }
    kart.x = pose.x; kart.y = pose.y; kart.heading = pose.h;
    kart.speed = ((pose.x - x) * Math.cos(pose.h) + (pose.y - y) * Math.sin(pose.h)) / STEP;
    kart.yaw = (pose.h - h) / STEP; kart.steering = d.steer;
    status.ticks += 1; this.cooldown = Math.max(0, this.cooldown - 1);
    this.settle(command, status.distanceToGoal, { x, y }, hit, pain);
  }

  step(action: Action): void {
    if (this.done) return;
    const { kart, status, world } = this;
    const surface = surfaceAt(world, kart.x, kart.y); this.surface = surface;
    const physics = SURFACE_PHYSICS[surface], plant = this.plant;
    const grip = physics.grip * (plant ? plant.gripScale : 1);
    const commanded = action;
    if (plant?.chassis) { this.stepChassis(action, plant, plant.chassis, grip, physics.drag); return; }
    if (plant) action = this.throughPlant(action, plant);
    const requested = clamp(action.steer, -1, 1);
    kart.steering += (requested - kart.steering) * 0.24; if (Math.abs(kart.steering) < 1e-4) kart.steering = 0;
    const lowSpeed = clamp(Math.abs(kart.speed) / 18, 0.18, 1);
    const turn = kart.steering * (0.65 + Math.abs(kart.speed) / 150) * grip * (plant?.turnScale ?? 1) * (kart.speed < -0.5 ? -1 : 1) * lowSpeed * STEP;
    kart.heading += turn; kart.yaw = turn / STEP;
    const throttle = clamp(action.throttle, 0, 1), reverse = clamp(action.reverse ?? 0, 0, 1), brake = clamp(action.brake, 0, 1);
    let acceleration = throttle * 55 - reverse * 45 - kart.speed * 0.23 * (plant ? plant.dragScale : 1);
    if (kart.speed > 0) acceleration -= brake * 75; else if (kart.speed < 0) acceleration += brake * 75;
    kart.speed = clamp(kart.speed + acceleration * STEP, -48, 90);
    if (physics.drag > 0) kart.speed *= 1 - physics.drag * (plant ? plant.dragScale : 1);
    if(world.obstacles.some(o=>floorItem(o)&&Math.hypot(kart.x-o.x,kart.y-o.y)<o.radius))kart.speed*=.97;
    const before = status.distanceToGoal,arrivalFrom={x:kart.x,y:kart.y};
    kart.x += Math.cos(kart.heading) * kart.speed * STEP; kart.y += Math.sin(kart.heading) * kart.speed * STEP;
    status.ticks += 1; this.cooldown = Math.max(0, this.cooldown - 1);
    let hit = false, contactPain=0;
    const impactSpeed=Math.abs(kart.speed);
    for (const o of world.obstacles) {
      // A compound prop's radius bounds its near-floor parts, so far-away props are skipped without looking at their parts.
      if(o.parts&&Math.hypot(kart.x-o.x,kart.y-o.y)>o.radius+KART_RADIUS+2)continue;
      for(const b of solids(o)){
        const c=contact(b,kart.x,kart.y,KART_RADIUS);if(!c)continue;
        const push=movable(o)?Math.min(c.depth,impactSpeed*STEP*.65):0;
        const ox=o.x-c.nx*push,oy=o.y-c.ny*push;
        const canPush=push>0&&!blocked(world,ox,oy,o.radius,o)&&surfaceAt(world,ox,oy)!=='water';
        if(canPush){o.x=ox;o.y=oy;}
        const depth=c.depth-(canPush?push:0)+.5;
        kart.x+=c.nx*depth;kart.y+=c.ny*depth;hit=true;
        const closing=Math.max(0,-kart.speed*(Math.cos(kart.heading)*c.nx+Math.sin(kart.heading)*c.ny));
        contactPain=Math.max(contactPain,(movable(o)?(canPush?.2:.45):1)*(.05+.95*(closing/90)**2));
      }
    }
    const limit=this.fenceLimits();
    if (Math.abs(kart.x) > limit.x) { kart.x = Math.sign(kart.x) * limit.x; hit = true;contactPain=Math.max(contactPain,.05+.95*(kart.speed*Math.cos(kart.heading)/90)**2); }
    if (Math.abs(kart.y) > limit.y) { kart.y = Math.sign(kart.y) * limit.y; hit = true;contactPain=Math.max(contactPain,.05+.95*(kart.speed*Math.sin(kart.heading)/90)**2); }
    if (hit) kart.speed *= 0.3;
    this.settle(commanded, before, arrivalFrom, hit, contactPain);
  }

  /** What follows any motion: pain and crashes, water, progress and arrivals. */
  private settle(commanded: Action, before: number, arrivalFrom: { x: number; y: number }, hit: boolean, contactPain: number): void {
    const { kart, status, world } = this;
    if (hit) {
      if (this.cooldown === 0) { status.collisions += 1;status.pain+=contactPain; status.score -= 12*contactPain; this.cooldown = 8; }
      if (status.pain >= 8) { status.crashed = true; status.crashReason = "accumulated impact pain"; }
    }
    if (surfaceAt(world, kart.x, kart.y) === "water") { status.crashed = true; status.crashReason = "drove into a pond"; status.score -= 60; kart.speed = 0; }
    const distance = Math.hypot(status.goalX - kart.x, status.goalY - kart.y);
    status.distanceToGoal = distance; status.score += (before - distance) * 0.05 - 0.002;
    const reached=this.goals.findIndex(g=>Math.hypot(g.x-kart.x,g.y-kart.y)<this.goalRadius);
    if (reached>=0&&!status.crashed&&this.arrivalEnabled) { const g=this.goals[reached];this.collectGoal(reached,noseArrivalBonus(this.goalRewards,kart.heading,kart.speed,g.x-arrivalFrom.x,g.y-arrivalFrom.y)); }
    kart.action = { steer: commanded.steer, throttle: commanded.throttle, brake: commanded.brake, reverse: commanded.reverse ?? 0 };
    if (status.ticks >= this.deadline) status.timedOut = true;
  }
}
