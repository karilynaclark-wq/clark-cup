// A photo shown at the shape it was taken.
//
// An iPhone photo is 4:3 or 3:4, and forcing it into a square crops a
// third of it away -- which is why you had to tap in to see what you
// had actually photographed. This asks the image for its real
// dimensions and gives the container that same ratio, so the whole
// picture fits with no letterboxing and nothing cut off.
//
// Sizes are remembered for the life of the app, so scrolling back
// through a week does not measure the same photo twice, and a size
// already known is used on the first render with no reflow.

import React, { useEffect, useState } from 'react';
import { Image, ImageStyle, StyleProp } from 'react-native';

const sizes = new Map<string, number>();

// 4:3 landscape until the real one arrives: a reasonable middle, so
// the jump is small either way for a portrait or a landscape shot.
const ASSUMED = 4 / 3;

export default function NaturalImage({
  uri,
  style,
  radius = 0,
}: {
  uri: string;
  style?: StyleProp<ImageStyle>;
  radius?: number;
}) {
  const [ratio, setRatio] = useState<number | null>(sizes.get(uri) ?? null);

  useEffect(() => {
    const known = sizes.get(uri);
    if (known) { setRatio(known); return; }
    let alive = true;
    Image.getSize(
      uri,
      (w, h) => {
        if (!alive || !w || !h) return;
        // Clamped so a panorama does not become a sliver and a very
        // tall photo does not push everything else off the screen.
        const r = Math.min(2.2, Math.max(0.5, w / h));
        sizes.set(uri, r);
        setRatio(r);
      },
      () => { if (alive) setRatio(ASSUMED); },
    );
    return () => { alive = false; };
  }, [uri]);

  return (
    <Image
      source={{ uri }}
      style={[
        { width: '100%', aspectRatio: ratio ?? ASSUMED, borderRadius: radius, backgroundColor: '#e8e2d8' },
        style,
      ]}
      // The container already matches the photo's shape, so cover and
      // contain agree and nothing is cropped either way.
      resizeMode="cover"
    />
  );
}
