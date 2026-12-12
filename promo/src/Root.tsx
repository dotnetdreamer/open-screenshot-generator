import React from "react";
import { PrismCompositions } from "./prism/Compositions";
import { Composition } from "remotion";
import {
  FAST_DURATION,
  MOBILE_DURATION,
  Promo,
  PromoFast,
  PromoMobile,
  TOTAL_DURATION,
} from "./Promo";
import { AI_DURATION, PromoAI, PromoAIMobile } from "./PromoAI";
import { STEPS_DURATION, StepsPromo } from "./steps/StepsPromo";
import { PromoVs, VS_DURATION } from "./vs/PromoVs";
import { FEATURES_DURATION, PromoFeatures } from "./features/PromoFeatures";
import { HERO_DURATION, HeroLaunch, LAUNCH_DURATION, PromoLaunch } from "./launch/LaunchPromo";
import { PromoRack, RACK_DURATION } from "./rack/PromoRack";

const RackComposition: React.FC = () => (
  // Everything that is not about making screenshots, patched into a modular
  // synth rack one module at a time. 4:5 for X and Instagram, 1440x1800 like
  // the film it copies; the scenes are laid out at 1080x1350 and scaled up.
  <Composition
    id="PromoRack"
    component={PromoRack}
    durationInFrames={RACK_DURATION}
    fps={60}
    width={1440}
    height={1800}
    defaultProps={{ withMusic: false }}
  />
);

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <PrismCompositions />
      <Composition
        id="PromoLaunch"
        component={PromoLaunch}
        durationInFrames={LAUNCH_DURATION}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="HeroLaunch"
        component={HeroLaunch}
        durationInFrames={HERO_DURATION}
        fps={30}
        width={1920}
        height={840}
      />
      <RackComposition />
      {/* The feature reel: what the editor does, then every release since
          July, each beat dated on the rail that rides the second act. */}
      <Composition
        id="PromoFeatures"
        component={PromoFeatures}
        durationInFrames={FEATURES_DURATION}
        fps={30}
        width={1920}
        height={1080}
      />
      {/* The "old way vs new way" hero cut for the top of openscrgen.app.
          Same 58s edit in both aspects; the scenes read useVideoConfig and
          reflow, so there is one implementation, not two. */}
      <Composition
        id="PromoVs"
        component={PromoVs}
        durationInFrames={VS_DURATION}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="PromoVsMobile"
        component={PromoVs}
        durationInFrames={VS_DURATION}
        fps={30}
        width={1080}
        height={1920}
      />
      <Composition
        id="Promo"
        component={Promo}
        durationInFrames={TOTAL_DURATION}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="PromoFast"
        component={PromoFast}
        durationInFrames={FAST_DURATION}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="PromoAI"
        component={PromoAI}
        durationInFrames={AI_DURATION}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="PromoAIMobile"
        component={PromoAIMobile}
        durationInFrames={AI_DURATION}
        fps={30}
        width={1080}
        height={1920}
      />
      <Composition
        id="PromoSteps"
        component={StepsPromo}
        durationInFrames={STEPS_DURATION}
        fps={30}
        width={1080}
        height={1920}
      />
      <Composition
        id="PromoMobile"
        component={PromoMobile}
        durationInFrames={MOBILE_DURATION}
        fps={30}
        width={1080}
        height={1920}
      />
    </>
  );
};
