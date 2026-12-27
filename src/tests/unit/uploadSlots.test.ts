import { EventEmitter } from 'events';
import { uploadSlots } from '../../api/middleware/uploadSlots';

function send(slots: ReturnType<typeof uploadSlots>, userId: string) {
  const res = Object.assign(new EventEmitter(), {
    code: 0, status(c: number) { this.code = c; return this; }, json() { return this; },
  });
  let allowed = false;
  slots({ auth: { userId, roles: [] } } as any, res as any, () => { allowed = true; });
  return { allowed, code: res.code, finish: () => res.emit('close') };
}

describe('upload slots', () => {
  it('limits uploads per seller and overall, and frees them when done', () => {
    const slots = uploadSlots(2, 3);
    const first = send(slots, 'a');
    expect(send(slots, 'a').allowed).toBe(true);
    expect(send(slots, 'a').code).toBe(429);
    expect(send(slots, 'b').allowed).toBe(true);
    expect(send(slots, 'c').code).toBe(429);
    first.finish();
    expect(send(slots, 'c').allowed).toBe(true);
  });
});
