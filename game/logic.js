// Pirate Tidebreaker — deterministic 30 Hz racing logic.

export const config = {
  dt: 1 / 30,
  totalGates: 8,
  minPassGates: 6,
  timeLimit: 65,
  startHull: 100,
  courseLength: 1210,
  baseSpeed: 40,
  accelSpeed: 48,
  brakeSpeed: 25,
  boostAdd: 17,
  speedPerGate: 1.4,
  steerRate: 1.35,
  jumpCooldown: 1.5,
  jumpDecay: 1.45,
  boostDuration: 2.1,
  invulnDuration: 0.8,
  gateBonusTime: 3,
  gateMissPenalty: 4,
  rockDamage: 24,
  waveDamage: 9,
  bankDamagePerSec: 6,
  channelHalfWidth: 18,
};

export function courseOffset(z) {
  return Math.sin(z * 0.005) * 0.32 + Math.sin(z * 0.012) * 0.12;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function buildCourseObjects() {
  const objects = [];
  let serial = 0;
  for (let i = 0; i < config.totalGates; i++) {
    objects.push({
      id: ++serial,
      kind: 'gate',
      z: 160 + i * 150,
      lane: Math.sin(i * 1.65 + 0.8) * 0.66,
      index: i,
      done: false,
      passed: false,
    });
    for (let k = 0; k < 3; k++) {
      const hazardLane =
        k === 1
          ? (i % 2 === 0 ? 0.05 : -0.05)
          : Math.sin(i * 2.1 + k * 2.4) * 0.74;
      objects.push({
        id: ++serial,
        kind: k === 0 ? 'wave' : 'rock',
        z: 100 + i * 150 + k * 31,
        lane: hazardLane,
        done: false,
      });
    }
  }
  return objects;
}

function makePlayer(id) {
  return {
    id,
    z: 0,
    lane: 0,
    speed: 32,
    hull: config.startHull,
    steer: 0,
    throttle: 0,
    jump: 0,
    jumpCooldown: 0,
    boost: 0,
    invuln: 0,
  };
}

export function setup(ctx, players) {
  const id = (players && players[0]) || 'player-1';
  const p = makePlayer(id);
  return {
    selfId: id,
    players: { [id]: p },
    objects: buildCourseObjects(),
    events: [],
    result: null,
    score: 0,
    timer: config.timeLimit,
    passed: 0,
    gate: 0,
    tick: ctx.tick || 0,
    serial: 100,
  };
}

function validateAction(state, playerId, action) {
  if (!action || typeof action !== 'object' || !state.players[playerId] || state.result) return false;
  if (action.type === 'input') {
    const steerOk = action.steer === undefined || (Number.isFinite(action.steer) && Math.abs(action.steer) <= 1);
    const thrOk = action.throttle === undefined || (Number.isFinite(action.throttle) && Math.abs(action.throttle) <= 1);
    return steerOk && thrOk;
  }
  if (action.type === 'jump') {
    return state.players[playerId].jumpCooldown <= 0;
  }
  return false;
}

function pushEvent(state, kind, extra = {}) {
  state.events.push({
    id: ++state.serial,
    kind,
    ...extra,
  });
  if (state.events.length > 48) state.events.shift();
}

export function applyAction(state, playerId, action, ctx) {
  if (playerId !== null) {
    if (!validateAction(state, playerId, action)) return state;
    const p = state.players[playerId];
    if (action.type === 'input') {
      if (action.steer !== undefined) p.steer = clamp(action.steer, -1, 1);
      if (action.throttle !== undefined) p.throttle = clamp(action.throttle, -1, 1);
    } else if (action.type === 'jump') {
      p.jump = 1;
      p.jumpCooldown = config.jumpCooldown;
      pushEvent(state, 'jump');
    }
    return state;
  }

  if (action.type !== 'tick' || state.result) return state;

  state.tick = ctx.tick;
  const dt = config.dt;
  const p = state.players[state.selfId];

  state.timer -= dt;
  if (state.timer < 0) state.timer = 0;

  // Steering + ocean cross-current drift
  p.lane += p.steer * dt * config.steerRate;
  p.lane -= Math.cos(p.z * 0.005) * 0.025 * p.speed * dt * 0.03;
  p.lane = clamp(p.lane, -1.13, 1.13);

  // Speed target (brake / cruise / full sail + passed gate ramp + wave boost)
  const baseTarget =
    p.throttle < -0.2 ? config.brakeSpeed : p.throttle > 0.2 ? config.accelSpeed : config.baseSpeed;
  const targetSpeed = baseTarget + state.passed * config.speedPerGate + (p.boost > 0 ? config.boostAdd : 0);
  p.speed += (targetSpeed - p.speed) * dt * 2.0;

  // Scraping rocky channel banks slows & damages hull
  if (Math.abs(p.lane) > 1.0) {
    p.speed *= Math.exp(-dt * 1.7);
    p.hull = Math.max(0, p.hull - dt * config.bankDamagePerSec);
  }

  p.z += p.speed * dt;

  p.jump = Math.max(0, p.jump - dt * config.jumpDecay);
  p.jumpCooldown = Math.max(0, p.jumpCooldown - dt);
  p.boost = Math.max(0, p.boost - dt);
  p.invuln = Math.max(0, p.invuln - dt);

  // Check gates and hazards
  for (const o of state.objects) {
    if (o.done || o.z > p.z) continue;
    o.done = true;

    if (o.kind === 'gate') {
      const tol = 0.48 - o.index * 0.022;
      const ok = Math.abs(p.lane - o.lane) < tol;
      state.gate++;
      if (ok) {
        o.passed = true;
        state.passed++;
        state.timer += config.gateBonusTime;
        state.score += 150;
        pushEvent(state, 'gate_pass', { gate: state.gate });
      } else {
        state.timer = Math.max(0, state.timer - config.gateMissPenalty);
        pushEvent(state, 'gate_miss', { gate: state.gate });
      }

      if (state.gate >= config.totalGates) {
        if (state.passed >= config.minPassGates) {
          state.score += Math.round(p.hull * 3 + state.timer * 10);
          state.result = 'win';
          pushEvent(state, 'win');
        } else {
          state.result = 'loss';
          pushEvent(state, 'loss', { reason: 'gates' });
        }
        return state;
      }
    } else {
      const hitRadius = o.kind === 'wave' ? 0.45 : 0.25;
      if (Math.abs(p.lane - o.lane) < hitRadius) {
        if (p.jump > 0.06) {
          p.boost = config.boostDuration;
          state.score += 80;
          pushEvent(state, 'wave_boost');
        } else if (p.invuln <= 0) {
          const dmg = o.kind === 'rock' ? config.rockDamage : config.waveDamage;
          p.hull = Math.max(0, p.hull - dmg);
          p.speed *= 0.55;
          p.invuln = config.invulnDuration;
          pushEvent(state, o.kind === 'rock' ? 'reef_hit' : 'swell_hit');
        }
      }
    }
  }

  if (p.hull <= 0) {
    state.result = 'loss';
    pushEvent(state, 'loss', { reason: 'hull' });
  } else if (state.timer <= 0) {
    state.result = 'loss';
    pushEvent(state, 'loss', { reason: 'timeout' });
  }

  return state;
}
