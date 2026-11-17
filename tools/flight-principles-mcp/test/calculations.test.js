import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMach, calculateLift, calculateStallSpeed, InputError } from '../src/calculations.js';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-10 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
const machArgs = { true_airspeed: 900, airspeed_unit: 'km/h', speed_of_sound: 295, sound_speed_unit: 'm/s' };

test('900 km/h and 295 m/s: independent Mach reference, not ground speed', () => {
  const result = calculateMach(machArgs);
  close(result.result.value, 50 / 59);
  assert.equal(result.inputs_si.true_airspeed_m_s, 250);
  assert.equal(result.sonic_relation, '低于当地声速');
  assert.ok(result.assumptions.some(text => text.includes('不是地速')));
});
test('knots and mixed units', () => close(calculateMach({ ...machArgs, true_airspeed: 360, airspeed_unit: 'kt', speed_of_sound: 1200, sound_speed_unit: 'km/h' }).result.value, 0.5556));
test('zero, sonic and supersonic results', () => {
  for (const factor of [0, 1, 2]) close(calculateMach({ ...machArgs, true_airspeed: factor * 295, airspeed_unit: 'm/s' }).result.value, factor);
});
for (const [label, args] of [
  ['missing sound speed', { true_airspeed: 900, airspeed_unit: 'km/h' }],
  ['missing unit', { ...machArgs, airspeed_unit: undefined }],
  ['zero sound speed', { ...machArgs, speed_of_sound: 0 }],
  ['negative speed', { ...machArgs, true_airspeed: -1 }],
  ['string numeric', { ...machArgs, true_airspeed: '900' }],
  ['nonfinite numeric', { ...machArgs, true_airspeed: Infinity }],
  ['unsupported speed unit', { ...machArgs, airspeed_unit: 'mph' }],
  ['altitude is not sound speed', { ...machArgs, altitude_m: 10000 }],
  ['ground speed is not TAS', { ...machArgs, ground_speed: 900 }],
]) test(`reject ${label}`, () => assert.throws(() => calculateMach(args), InputError));

// Independent reference: q = 0.5*1.2*50^2 = 1500 Pa; L = q*20*0.8 = 24000 N.
const complete = { lift_n: 24000, density_kg_m3: 1.2, true_airspeed: 180, airspeed_unit: 'km/h', wing_area_m2: 20, lift_coefficient: 0.8 };
for (const [target, expected] of Object.entries({ lift_n: 24000, density_kg_m3: 1.2, true_airspeed: 50, wing_area_m2: 20, lift_coefficient: 0.8 })) {
  test(`lift inverse solve ${target}`, () => {
    const args = { ...complete, solve_for: target };
    delete args[target];
    if (target === 'true_airspeed') delete args.airspeed_unit;
    close(calculateLift(args).result.value, expected);
  });
}
test('zero lift valid for zero coefficient; inverse division by zero rejected', () => {
  const args = { ...complete, solve_for: 'lift_n', lift_coefficient: 0 };
  delete args.lift_n;
  assert.equal(calculateLift(args).result.value, 0);
  const inverse = { ...complete, solve_for: 'wing_area_m2', lift_coefficient: 0 };
  delete inverse.wing_area_m2;
  assert.throws(() => calculateLift(inverse), InputError);
});
test('overdetermined problem rejected instead of silently ignoring given answer', () => assert.throws(() => calculateLift({ ...complete, solve_for: 'lift_n' }), InputError));
test('missing lift parameter rejected', () => assert.throws(() => calculateLift({ solve_for: 'lift_n', density_kg_m3: 1.2 }), InputError));
test('overflow is an error, never Infinity/null in a result', () => {
  assert.throws(() => calculateLift({ solve_for: 'lift_n', density_kg_m3: 1e308, true_airspeed: 1e308, airspeed_unit: 'm/s', wing_area_m2: 20, lift_coefficient: 0.8 }), InputError);
});
test('4g doubles 1g stall speed; kt and SI results agree', () => {
  const result = calculateStallSpeed({ load_factor: 4, baseline_stall_speed: 60, speed_unit: 'kt' });
  assert.equal(result.result.value, 2);
  assert.equal(result.stall_speed_in_input_unit.value, 120);
  close(result.stall_speed.value, 61.73333333333333);
});
test('ratio-only calculation does not invent a baseline speed', () => {
  const result = calculateStallSpeed({ load_factor: 2 });
  close(result.result.value, Math.SQRT2);
  assert.equal(result.stall_speed, undefined);
});
test('1g and positive fractional load factors', () => {
  close(calculateStallSpeed({ load_factor: 1 }).result.value, 1);
  close(calculateStallSpeed({ load_factor: 0.25 }).result.value, 0.5);
});
test('stall conditions invalid or incomplete', () => {
  for (const args of [{ load_factor: 0 }, { load_factor: -1 }, { load_factor: 2, baseline_stall_speed: 60 },
    { load_factor: 2, speed_unit: 'kt' }, { load_factor: 2, bank_angle: 60 }]) {
    assert.throws(() => calculateStallSpeed(args), InputError);
  }
});
test('extreme values must not silently become zero or JSON null', () => {
  assert.throws(() => calculateMach({ ...machArgs, true_airspeed: 5e-324, airspeed_unit: 'km/h' }), InputError);
  assert.throws(() => calculateMach({ ...machArgs, true_airspeed: 5e-324, airspeed_unit: 'm/s', speed_of_sound: 1e308 }), InputError);
  assert.throws(() => calculateStallSpeed({ load_factor: 4, baseline_stall_speed: 1e308, speed_unit: 'kt' }), InputError);
});
