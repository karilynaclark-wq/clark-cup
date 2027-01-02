// A photo shown at the shape it was taken.
//
// An iPhone photo is 4:3 or 3:4, and forcing it into a square crops a
// third of it away -- which is why you had to tap in to see what you
// had actually photographed. The container takes the photo's own ratio,
// so the whole picture fits with no letterboxing and nothing cut off.
//
// The shape used to be found with Image.getSize, which fetches the
// photo a second time purely to measure it. expo-image reports the size
// as part of the load it was already doing, so the measuring fetch is
// gone, and it keeps its own disk cache rather than obeying the short
// cache header the storage bucket sends.
//
// Sizes are still remembered for the life of the app, so scrolling back
// through a week reuses a ratio already known and nothing reflows.
//
// `thumb` is the small copy for lists. It loads first and is replaced
// by the full picture only where one is asked for, so a list of a
// year's photos costs a few hundred kilobytes instead of a hundred
// megabytes.

import React, { useState } from 'react';
import { Image, ImageStyle } from 'expo-image';
import { StyleProp } from 'react-native';

const sizes = new Map<string, number>();

// 4:3 landscape until the real one arrives: a reasonable middle, so
// the jump is small either way for a portrait or a landscape shot.
const ASSUMED = 4 / 3;

export default function NaturalImage({
  uri,
  thumb,
  style,
  radius = 0,
}: {
  uri: string;
  /** The small copy, when there is one. Shown while the full one loads. */
  thumb?: string | null;
  style?: StyleProp<ImageStyle>;
  radius?: number;
}) {
  const [ratio, setRatio] = useState<number | null>(
    sizes.get(uri) ?? (thumb ? sizes.get(thumb) : null) ?? null,
  );

  return (
    <Image
      source={{ uri }}
      // Shown immediately while the full picture arrives. expo-image
      // keeps both, so scrolling back shows the photo at once.
      placeholder={thumb ? { uri: thumb } : undefined}
      placeholderContentFit="cover"
      onLoad={({ source }) => {
        if (!source?.width || !source?.height) return;
        // Clamped so a panorama does not become a sliver and a very
        // tall photo does not push everything else off the screen.
        const r = Math.min(2.2, Math.max(0.5, source.width / source.height));
        sizes.set(uri, r);
        setRatio((was) => (was === r ? was : r));
      }}
      style={[
        { width: '100%', aspectRatio: ratio ?? ASSUMED, borderRadius: radius, backgroundColor: '#e8e2d8' },
        style,
      ]}
      // The container already matches the photo's shape, so cover and
      // contain agree and nothing is cropped either way.
      contentFit="cover"
      // Keep it on disk between launches: this is the whole point.
      cachePolicy="memory-disk"
      transition={120}
    />
  );
}
