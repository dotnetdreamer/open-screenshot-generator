"use client";
import type React from 'react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UploadCloudIcon, ClapperboardIcon } from 'lucide-react';
import type { VideoDeviceElementProps as VideoDeviceElementType } from '@/types/artboard';
import { saveMedia, storedState, useMediaUrl, useStoredPicture, VIDEO_ACCEPT } from '@/lib/mediaStore';
import { useToast } from '@/hooks/use-toast';
import { withBasePath } from '@/lib/basePath';
import { useTimelineVideo } from '@/lib/video/useTimelineVideo';
import { RECORDING_FAILURE_MESSAGE, useRecordingFailure } from '@/lib/video/useRecordingFailure';
import { uploadKeepsAudio } from '@/lib/video/recordingAudio';
import { getFlatDeviceChrome, getFlatFrameStyles, renderDeviceBody } from './deviceChrome';

interface VideoDeviceElementComponentProps {
  element: VideoDeviceElementType;
  onUpdate: (updates: Partial<VideoDeviceElementType>) => void;
  isSelected: boolean;
  /** Board this mockup sits on, so the recording can follow its timeline. */
  artboardId?: string;
}

/**
 * Device mockup whose screen plays a screen recording (App Preview videos).
 * The frame itself is the SAME chrome the screenshot mockup draws
 * (elements/deviceChrome.tsx), so bezels, notches and Dynamic Islands can
 * never drift apart between the two element types. What differs is the screen
 * content and the properties: a recording, a trim, a fit — no screenshot rect,
 * no 3D pose.
 */
export function VideoDeviceElement({ element, onUpdate, isSelected, artboardId }: VideoDeviceElementComponentProps) {
  const videoInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();
  const mediaUrl = useMediaUrl(element.mediaId);
  // An uploaded recording wins; otherwise the project may carry its own footage
  // (a demo asset path or an embedded data: URL) that survives export/import.
  const screenVideoSrc = element.mediaId ? mediaUrl ?? undefined : element.videoSrc ? withBasePath(element.videoSrc) : undefined;
  // Template posters are public paths; a migrated project may hold an
  // asset:<id> reference instead — both come out of this as an <img>-able URL.
  const { src: posterUrl, state: posterState } = useStoredPicture(element.posterSrc);
  // The screen shows the recording, or else the poster, or else an empty state.
  const recordingState = storedState(element.mediaId, mediaUrl);
  const screenState =
    recordingState === 'reading'
      ? recordingState
      : screenVideoSrc
        ? undefined
        : recordingState === 'gone' && !element.posterSrc
          ? recordingState
          : posterState;
  useTimelineVideo(
    videoRef,
    {
      trimStart: element.trimStart,
      trimEnd: element.trimEnd,
      durationSeconds: element.durationSeconds,
      keepAudio: element.keepAudio,
      volume: element.volume,
    },
    artboardId,
    screenVideoSrc
  );
  const failed = useRecordingFailure(videoRef, screenVideoSrc);

  const effectiveWidth = element.size.width * (element.scale || 1);
  const chrome = getFlatDeviceChrome(element.deviceType, effectiveWidth, element.frameColor);
  const { frame, screen } = getFlatFrameStyles(chrome, effectiveWidth, {
    frameColor: element.frameColor,
    frameOpacity: element.frameOpacity,
    frameStyle: element.frameStyle,
    notchColor: element.notchColor,
    scale: element.scale,
  });
  // Chassis devices ignore the outline preset (see deviceChrome), so it must
  // not suppress the drop shadow either.
  const isTranslucent =
    (element.frameOpacity ?? 1) < 1 || (!chrome.chassis && element.frameStyle === 'outline');

  const handleRecordingUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (videoInputRef.current) videoInputRef.current.value = '';
    if (!file) return;
    setIsLoading(true);
    try {
      const { id, probe } = await saveMedia(file, file.name);
      onUpdate({
        mediaId: id,
        naturalVideoWidth: probe.width,
        naturalVideoHeight: probe.height,
        durationSeconds: probe.duration,
        trimStart: undefined,
        trimEnd: undefined,
        keepAudio: uploadKeepsAudio(element),
      });
    } catch (error) {
      toast({
        title: 'Could not load recording',
        description: error instanceof Error ? error.message : 'The file could not be read.',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const fit = element.objectFit || 'cover';

  return (
    <div
      className="w-full h-full flex items-center justify-center bg-transparent group"
      // Inherit DraggableElement's cursor so a selected device shows the grab
      // hand it is actually offering, instead of a plain arrow.
      style={{ cursor: 'inherit', position: 'relative' }}
      // What its screen shows still being read, or gone, for a capture
      // (StoredPictureState): the recording, or the poster in its place.
      data-stored-picture={screenState}
    >
      <div
        className="device-container"
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          // The global .device-container drop-shadow reads as a dirty halo
          // behind see-through or hollow frames.
          filter: isTranslucent ? 'none' : undefined,
        }}
      >
        <div style={frame} data-device-frame={element.id}>
          {/* A Mac's shell, or a tablet's glass and camera, behind the screen */}
          {renderDeviceBody(chrome, { width: effectiveWidth, height: element.size.height * (element.scale || 1) }, element)}
          <div style={screen} data-device-screen={element.id}>
            {/* Cutout sits above the screen content, exactly as on a real phone */}
            {chrome.notch}

            {screenVideoSrc ? (
              <video
                ref={videoRef}
                data-screen-video={element.id}
                src={screenVideoSrc}
                muted
                loop
                playsInline
                style={{ width: '100%', height: '100%', objectFit: fit, display: 'block' }}
                draggable={false}
              />
            ) : posterUrl ? (
              // Template placeholder until the user drops their recording in.
              <img
                src={withBasePath(posterUrl)}
                alt="Placeholder app screen"
                style={{ width: '100%', height: '100%', objectFit: fit, display: 'block' }}
                draggable={false}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-muted/20 text-muted-foreground text-center p-2">
                <ClapperboardIcon className="w-1/4 h-1/4 opacity-50 mb-2" />
                <p style={{ fontSize: `${Math.max(14, effectiveWidth * 0.055)}px` }}>
                  {`${chrome.label}, no recording yet`}
                </p>
              </div>
            )}

            {failed && screenVideoSrc && (
              <div
                data-export-exclude
                className="absolute inset-0 flex flex-col items-center justify-center bg-muted p-2 text-center text-muted-foreground"
                style={{ zIndex: 4 }}
              >
                <ClapperboardIcon className="w-1/4 h-1/4 opacity-50 mb-2" />
                <p style={{ fontSize: `${Math.max(14, effectiveWidth * 0.055)}px` }}>
                  {RECORDING_FAILURE_MESSAGE}
                </p>
              </div>
            )}

            {/* Drop-your-recording affordance, shown over the poster too */}
            {isSelected && !screenVideoSrc && (
              <div
                data-export-exclude
                className="absolute inset-0 flex items-center justify-center"
                style={{ zIndex: 5, backgroundColor: element.posterSrc ? 'rgba(0,0,0,0.35)' : 'transparent' }}
              >
                <Button
                  variant="outline"
                  className="h-auto bg-background/90 hover:bg-background"
                  style={{
                    fontSize: `${Math.max(14, effectiveWidth * 0.065)}px`,
                    padding: `${effectiveWidth * 0.02}px ${effectiveWidth * 0.045}px`,
                    borderRadius: `${effectiveWidth * 0.025}px`,
                  }}
                  onClick={() => videoInputRef.current?.click()}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <UploadCloudIcon className="mr-1.5" style={{ width: '1em', height: '1em' }} />
                  Upload Recording
                </Button>
              </div>
            )}
            {isSelected && screenVideoSrc && (
              <div
                data-export-exclude
                data-touch-reveal
                className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 hover:opacity-100 transition-opacity"
                style={{ zIndex: 5 }}
              >
                <Button
                  variant="secondary"
                  className="h-auto bg-background/90 hover:bg-background"
                  style={{
                    fontSize: `${Math.max(14, effectiveWidth * 0.06)}px`,
                    padding: `${effectiveWidth * 0.018}px ${effectiveWidth * 0.04}px`,
                    borderRadius: `${effectiveWidth * 0.025}px`,
                  }}
                  onClick={() => videoInputRef.current?.click()}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  Change Recording
                </Button>
              </div>
            )}

            {isLoading && (
              <div
                data-export-exclude
                className="absolute inset-0 flex items-center justify-center bg-background/50"
                style={{ zIndex: 6 }}
              >
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
              </div>
            )}
          </div>
        </div>
      </div>

      <Input
        type="file"
        ref={videoInputRef}
        className="hidden"
        accept={VIDEO_ACCEPT}
        onChange={handleRecordingUpload}
      />
    </div>
  );
}
