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
  const stop = (): void => { engine.current?.dispose(); engine.current = null; };
  /** The scene cannot be drawn, from the start or later on: the stage says so and the rest of the page goes on. */
  const giveUp = (error: unknown): void => {
    console.warn('office scene not available', error);
    stop();
    setFailed(true);
  };

  useEffect(() => {
    if (host.current === null) return;
    try {
      const style = getComputedStyle(document.documentElement);
      engine.current = createStageEngine(host.current, colorsFrom((name) => style.getPropertyValue(name).trim()), (action) => send.current(action), giveUp);
    } catch (error) {
      giveUp(error);
    }
    return stop;
  }, []);
  useEffect(() => {
    try {
      engine.current?.update({ model, view, only });
    } catch (error) {
      giveUp(error);
    }
  }, [model, view, only]);

  if (failed) return <div className="office-stage" data-scene="none">{NO_SCENE}</div>;
  // Everything in the picture can also be read and pressed in the side panel, so it is hidden from assistive technology.
  return <div ref={host} className="office-stage" data-scene="three" data-pointer={takesPointer(only) ? 'drag' : 'none'} aria-hidden="true" />;
}
