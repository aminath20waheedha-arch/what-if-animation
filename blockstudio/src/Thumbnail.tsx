import React, { useMemo } from 'react';
import Svg, { Defs, LinearGradient, Polygon, Rect, Stop } from 'react-native-svg';
import { Thumb, layoutThumb } from './thumbs';

/** Isometric preview of a world: sky band, ground fill, then the parts back to front. */
export function Thumbnail({ thumb, width, height }: { thumb?: Thumb; width: number; height: number }) {
  const polys = useMemo(() => (thumb ? layoutThumb(thumb, width, height * 0.9) : []), [thumb, width, height]);
  const ground = thumb?.ground ?? '#5d5d5d';
  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#5d9be0" />
          <Stop offset="1" stopColor="#cfe6f7" />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={width} height={height * 0.38} fill="url(#sky)" />
      <Rect x={0} y={height * 0.38} width={width} height={height * 0.62} fill={ground} />
      {polys.map((p, i) => (
        <Polygon key={i} points={p.points.map(([x, y]) => `${x.toFixed(1)},${(y + height * 0.1).toFixed(1)}`).join(' ')} fill={p.fill} stroke="rgba(0,0,0,0.25)" strokeWidth={0.5} />
      ))}
    </Svg>
  );
}
