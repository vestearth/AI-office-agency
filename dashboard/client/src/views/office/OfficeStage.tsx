import { useEffect, useRef, useState } from 'react';
import type { OfficeModel } from './officeModel';
import type { OfficeAction, OfficeView } from './officeState';
import { NO_SCENE } from './officeText';
import { colorsFrom } from './scene/officeColors';
import { takesPointer } from './officePhone';
import { createStageEngine, type StageEngine } from './stageEngine';

/** The 3D picture of the office. only = the single room to draw (narrow screens); null = the whole office. */
export default function OfficeStage({ model, view, dispatch, only }: { model: OfficeModel; view: OfficeView; dispatch: (a: OfficeAction) => void; only: string | null }): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<StageEngine | null>(null);
  const send = useRef(dispatch);
  send.current = dispatch;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (host.current === null) return;
    try {
      const style = getComputedStyle(document.documentElement);
      engine.current = createStageEngine(host.current, colorsFrom((name) => style.getPropertyValue(name).trim()), (action) => send.current(action));
    } catch (error) {
      console.warn('office scene not available', error);
      setFailed(true);
      return;
    }
    return () => { engine.current?.dispose(); engine.current = null; };
  }, []);
  useEffect(() => { engine.current?.update({ model, view, only }); }, [model, view, only]);

  if (failed) return <div className="office-stage" data-scene="none">{NO_SCENE}</div>;
  // Everything in the picture can also be read and pressed in the side panel, so it is hidden from assistive technology.
  return <div ref={host} className="office-stage" data-scene="three" data-pointer={takesPointer(only) ? 'drag' : 'none'} aria-hidden="true" />;
}
