import React from "react";
import { Cover } from "./Cover";
import { Composition, Still } from "remotion";
import { PRISM_FPS, PRISM_LENGTH, Prism } from "./Prism";

export const PrismCompositions = () => (
  <>
    <Composition
      id="Prism"
      component={Prism}
      durationInFrames={PRISM_LENGTH}
      fps={PRISM_FPS}
      width={1920}
      height={1080}
    />
    <Composition
      id="PrismMobile"
      component={Prism}
      durationInFrames={PRISM_LENGTH}
      fps={PRISM_FPS}
      width={1080}
      height={1920}
    />
    <Still id="PrismCover" component={Cover} width={1920} height={1080} />
    <Still id="PrismMobileCover" component={Cover} width={1080} height={1920} />
  </>
);
