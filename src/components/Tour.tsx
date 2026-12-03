import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Compass, Tablet, Wifi, WifiOff, X } from 'lucide-react';
import { useEngine } from '../sync/instance.ts';
import { unfinishedWork } from '../model/dash.ts';
import { openDevice } from '../handoff.ts';
import { markTourSeen } from '../features/tour.ts';
import { gsap, reducedMotion } from '../motion.ts';

/**
 * A 60-second guided run through the brief's own scenario: edit on this device, lose the network,
 * open a second device, come back online. Steps advance on their own when you do the thing.
 */
export function Tour({ onClose }: { onClose: () => void }) {
  const e = useEngine();
  const [step, setStep] = useState(0);
  const [openedTablet, setOpenedTablet] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [docEdited, setDocEdited] = useState(false);
  const edited = docEdited || unfinishedWork(e).drafts.length > 0;

  useEffect(() => markTourSeen(), []);
  useEffect(() => e.onLocalWrite(() => setDocEdited(true)), [e]); // any document edit counts
  useLayoutEffect(() => {
    if (ref.current && !reducedMotion) gsap.from(ref.current, { y: 16, opacity: 0, duration: 0.5, ease: 'expo.out' });
  }, [step]);

  // Advance automatically when the step's action has happened, however it was done.
  useEffect(() => {
    if (step === 1 && edited) setStep(2);
    if (step === 2 && !e.netEnabled) setStep(3);
    if (step === 4 && e.netEnabled && e.status === 'online') setStep(5);
  }, [step, edited, e.netEnabled, e.status]);

  const finish = () => {
    if (!e.netEnabled) e.setNetwork(true);
    onClose();
  };

  const steps = [
    {
      title: 'Websites that resume themselves',
      body: 'Continuum rebuilds exactly where you were — the step, the selection, your unsaved text and even the caret — on any device, even after going offline. Try it in a minute.',
      action: (
        <button
          className="btn primary sm"
          onClick={() => {
            e.setSess('stage', 'build');
            setStep(1);
          }}
        >
          <Compass size={14} /> Start the tour
        </button>
      ),
    },
    {
      title: '1 · Change something, don’t save it',
      body: 'Click any widget and edit its title in the editor (don’t press Apply), or type in the dashboard title at the top.',
      action: (
        <button className="btn sm" onClick={() => setStep(2)}>
          I’ve made a change
        </button>
      ),
    },
    {
      title: '2 · Lose the network',
      body: 'Go offline and keep working. Every change is kept on this device: watch the status pill count them.',
      action: (
        <button className="btn primary sm" onClick={() => e.setNetwork(false)}>
          <WifiOff size={14} /> Go offline
        </button>
      ),
    },
    {
      title: '3 · Pick it up on another device',
      body: openedTablet
        ? 'The tablet opened on the same step, with the same widget and your unsaved work — rebuilt for a smaller screen. Changes this device made offline will arrive as soon as it reconnects.'
        : 'Open a tablet window signed in as you. Notice what it brings back.',
      action: openedTablet ? (
        <button className="btn sm" onClick={() => setStep(4)}>
          Next
        </button>
      ) : (
        <button
          className="btn primary sm"
          onClick={() => {
            openDevice({ name: 'Tablet', kind: 'tablet' });
            setOpenedTablet(true);
          }}
        >
          <Tablet size={14} /> Open as tablet
        </button>
      ),
    },
    {
      title: '4 · Come back online',
      body: 'Everything queued here replays to the server. If both devices changed the same thing, it is merged or kept for you to review under Conflicts — never silently dropped.',
      action: (
        <button className="btn primary sm" onClick={() => e.setNetwork(true)}>
          <Wifi size={14} /> Go online
        </button>
      ),
    },
    {
      title: 'That’s the whole idea',
      body: 'Also try: Demo → Crash this tab mid-edit, the Sync map, and Inspector → Time travel. This tour is under Demo any time.',
      action: (
        <button className="btn primary sm" onClick={finish}>
          <Check size={14} /> Done
        </button>
      ),
    },
  ];
  const s = steps[step];

  return (
    <aside className="tour" ref={ref} aria-label="Guided tour" aria-live="polite">
      <div className="tour-head">
        <span className="tour-dots" aria-hidden>
          {steps.map((_, i) => (
            <i key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />
          ))}
        </span>
        <button className="icon-btn sm" onClick={finish} aria-label="Close the tour">
          <X size={13} />
        </button>
      </div>
      <h3>{s.title}</h3>
      <p>{s.body}</p>
      <div className="row">{s.action}</div>
    </aside>
  );
}
