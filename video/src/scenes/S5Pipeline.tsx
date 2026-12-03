import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Backdrop, Caption, Kicker, Kinetic, mix, prog } from '../lib';
import { BODY, C, DISPLAY, IN_OUT, MONO } from '../theme';

const Y = 430;
const NODES = [
  { x: 210, label: 'Device', sub: 'optimistic UI' },
  { x: 540, label: 'Outbox', sub: 'IndexedDB' },
  { x: 870, label: 'WebSocket', sub: 'validated frames' },
  { x: 1200, label: 'Sequencer', sub: 'HLC + seq #' },
  { x: 1530, label: 'Event log', sub: 'compacted JSONL' },
  { x: 1780, label: 'Every device', sub: 'one frame per tick' },
];

/** Position along the pipeline for t in [0, 5] (node index space). */
const at = (t: number) => {
  const i = Math.min(NODES.length - 2, Math.floor(t));
  return mix(NODES[i].x, NODES[i + 1].x, t - i);
};

const CODE = [
  ['k', 'private apply', '(op: ClientOp): SubmitResult {'],
  ['c', '  // idempotent replay of a resent outbox', ''],
  ['n', '  if (this.ids.has(op.id)) return', ' { out: [] };'],
  ['n', '  const reason = this.check(op);', '  // roles, re-checked on replay'],
  ['h', '  if (isFromFuture(op.hlc))', ' op = { ...op, hlc: this.clock.now() };'],
  ['n', '  const cur = this.state.get(op.path);', ''],
  ['h', '  const concurrent = cur.seq > op.seenSeq', ' && cur.device !== op.device;'],
  ['n', '  if (!concurrent) return', ' this.append({ ...op, applied: true });'],
  ['h', '  const merged = merge3(base, cur.value, op.value);', ''],
  ['c', '  // …or newest wins, and the loser is kept for review', ''],
] as const;

/** One operation's journey, then the same thing with the network down. */
export function S5Pipeline() {
  const f = useCurrentFrame();
  const draw = prog(f, 0, 50);
  const offline = f >= 175 && f < 330;
  const wsColor = offline ? C.ember : C.lime;
  // a single op: device → … → log (frames 60 → 150)
  const t1 = interpolate(f, [60, 150], [0, 4], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: IN_OUT });
  const seq = f < 120 ? 141 : f < 340 ? 142 : Math.min(145, 142 + Math.floor((f - 340) / 14) + 1);
  const queued = offline ? Math.min(3, Math.floor((f - 190) / 28) + 1) : f >= 330 ? 0 : 0;
  const code = prog(f, 420, 30, IN_OUT);

  return (
    <AbsoluteFill>
      <Backdrop />
      <div style={{ position: 'absolute', top: 70, width: '100%' }}>
        <Kinetic text="Every keystroke is an operation." start={4} size={54} out={170} />
      </div>
      <AbsoluteFill style={{ transform: `translateY(${-code * 170}px) scale(${mix(1, 0.86, code)})` }}>
        {/* links */}
        {NODES.slice(0, -1).map((n, i) => {
          const next = NODES[i + 1];
          const isWs = i === 1;
          return (
            <div
              key={i}
              style={{
                position: 'absolute',
                left: n.x,
                top: Y,
                width: (next.x - n.x) * draw,
                height: 3,
                background:
                  isWs && offline
                    ? `repeating-linear-gradient(90deg, ${C.ember} 0 12px, transparent 12px 22px)`
                    : `${isWs ? wsColor : C.lime}88`,
                boxShadow: `0 0 12px ${isWs ? wsColor : C.lime}66`,
              }}
            />
          );
        })}
        {offline && (
          <div
            style={{
              position: 'absolute',
              left: 690,
              top: Y - 34,
              fontFamily: DISPLAY,
              fontSize: 44,
              color: C.ember,
              fontWeight: 700,
            }}
          >
            ✕
          </div>
        )}
        {/* nodes */}
        {NODES.map((n, i) => {
          const show = prog(f, 6 + i * 6, 18);
          const hot = (i === 1 && offline) || (i === 3 && f >= 118 && f < 132);
          const color = i === 1 && offline ? C.ember : C.lime;
          return (
            <div
              key={n.label}
              style={{ position: 'absolute', left: n.x - 90, top: Y - 70, width: 180, textAlign: 'center', opacity: show }}
            >
              <div
                style={{
                  width: 140,
                  height: 140,
                  margin: '0 auto',
                  borderRadius: 36,
                  background: C.glass,
                  border: `2px solid ${color}${hot ? 'ff' : '66'}`,
                  boxShadow: hot ? `0 0 60px ${color}aa` : `0 0 24px ${color}22`,
                  display: 'grid',
                  placeItems: 'center',
                  fontFamily: DISPLAY,
                  fontSize: i === 3 ? 34 : 18,
                  fontWeight: 700,
                  color: C.ink,
                }}
              >
                {i === 3 ? (
                  `#${seq}`
                ) : i === 1 ? (
                  <OutboxStack n={queued} />
                ) : (
                  <span style={{ fontFamily: MONO, color: C.muted, fontSize: 30 }}>{['◧', '', '⇄', '', '≣', '◫'][i]}</span>
                )}
              </div>
              <div style={{ fontFamily: DISPLAY, fontSize: 30, fontWeight: 600, color: C.ink, marginTop: 18 }}>{n.label}</div>
              <div style={{ fontFamily: MONO, fontSize: 17, color: C.muted, marginTop: 4 }}>{n.sub}</div>
            </div>
          );
        })}
        {/* the op token */}
        {f >= 60 && f < 175 && (
          <Token
            x={f < 150 ? at(t1) : mix(NODES[4].x, NODES[5].x, prog(f, 150, 18))}
            label="w/btc/title"
            value="“90-day trend for Q4”"
            hlc="0mid8k2ab.00003.laptop"
            seq={f >= 120 ? 142 : undefined}
          />
        )}
        {/* offline: three tokens pile into the outbox */}
        {offline &&
          [0, 1, 2].map((k) => {
            const s = 190 + k * 28;
            const t = prog(f, s, 22);
            if (f < s) return null;
            return (
              <Dot
                key={k}
                x={mix(NODES[0].x, NODES[1].x, t)}
                y={Y - 6 - k * 0}
                color={C.ember}
                opacity={1 - prog(f, s + 22, 8)}
              />
            );
          })}
        {/* back online: replay burst */}
        {f >= 330 &&
          f < 420 &&
          [0, 1, 2].map((k) => {
            const s = 336 + k * 14;
            const t = interpolate(f, [s, s + 40], [1, 4], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: IN_OUT,
            });
            if (f < s) return null;
            return <Dot key={k} x={at(t)} y={Y - 2} color={C.lime} opacity={1 - prog(f, s + 40, 10)} />;
          })}
      </AbsoluteFill>

      {f < 175 && f >= 64 && (
        <Caption
          kicker="One operation"
          text="Stamped with a hybrid logical clock. Ordered once, by the server."
          start={66}
          out={160}
        />
      )}
      {offline && (
        <Caption
          kicker="Offline"
          text="Changes queue on the device. Nothing waits on the network."
          start={182}
          out={318}
          accent={['queue']}
        />
      )}
      {f >= 330 && f < 420 && (
        <Caption
          kicker="Back online"
          text="Replayed exactly once, in order, re-checked against permissions."
          start={332}
          out={410}
        />
      )}

      {/* code close-up */}
      <div
        style={{
          position: 'absolute',
          left: 260,
          right: 260,
          bottom: 70,
          opacity: code,
          transform: `translateY(${(1 - code) * 80}px)`,
          borderRadius: 24,
          background: 'rgba(12,12,11,0.92)',
          border: `1px solid ${C.line2}`,
          boxShadow: `0 40px 120px rgba(0,0,0,0.7), 0 0 60px ${C.lime}14`,
          padding: '26px 36px',
        }}
      >
        <Kicker color={C.muted} style={{ fontSize: 15, marginBottom: 14 }}>
          server/sync.ts — the sequencer
        </Kicker>
        {CODE.map(([kind, a, b], i) => {
          const hl = kind === 'h' && f >= 440 + i * 6;
          return (
            <div
              key={i}
              style={{
                fontFamily: MONO,
                fontSize: 23,
                lineHeight: '36px',
                whiteSpace: 'pre',
                color: kind === 'c' ? C.muted : kind === 'k' ? C.lime : C.ink,
                background: hl ? `${C.lime}1a` : 'transparent',
                borderLeft: `3px solid ${hl ? C.lime : 'transparent'}`,
                paddingLeft: 12,
                opacity: prog(f, 424 + i * 3, 12),
              }}
            >
              {a}
              <span style={{ color: kind === 'c' ? C.muted : C.ink2 }}>{b}</span>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

function Token({ x, label, value, hlc, seq }: { x: number; label: string; value: string; hlc: string; seq?: number }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: Y - 190,
        transform: 'translateX(-50%)',
        padding: '12px 18px',
        borderRadius: 16,
        background: C.glass,
        border: `1px solid ${C.lime}88`,
        boxShadow: `0 0 40px ${C.lime}44`,
        fontFamily: MONO,
        fontSize: 18,
        color: C.ink2,
        whiteSpace: 'nowrap',
      }}
    >
      <div>
        <span style={{ color: C.lime }}>{label}</span> ={' '}
        <span style={{ color: C.ink, fontFamily: BODY, fontWeight: 600 }}>{value}</span>
      </div>
      <div style={{ color: C.muted, fontSize: 15, marginTop: 4 }}>
        hlc {hlc}
        {seq ? <span style={{ color: C.lime }}> · seq #{seq}</span> : null}
      </div>
      <div
        style={{
          position: 'absolute',
          left: '50%',
          bottom: -60,
          width: 2,
          height: 60,
          background: `linear-gradient(${C.lime}, transparent)`,
        }}
      />
    </div>
  );
}

function Dot({ x, y, color, opacity = 1 }: { x: number; y: number; color: string; opacity?: number }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: x - 12,
        top: y - 10,
        width: 24,
        height: 24,
        borderRadius: '50%',
        background: color,
        boxShadow: `0 0 30px ${color}, 0 0 60px ${color}88`,
        opacity,
      }}
    />
  );
}

function OutboxStack({ n }: { n: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <div style={{ display: 'flex', gap: 5 }}>
        {[0, 1, 2].map((k) => (
          <span
            key={k}
            style={{
              width: 16,
              height: 16,
              borderRadius: 5,
              background: k < n ? C.ember : 'rgba(238,235,229,0.12)',
              boxShadow: k < n ? `0 0 14px ${C.ember}` : 'none',
            }}
          />
        ))}
      </div>
      <span style={{ fontFamily: MONO, fontSize: 15, color: n ? C.ember : C.muted }}>{n ? `${n} queued` : 'empty'}</span>
    </div>
  );
}
