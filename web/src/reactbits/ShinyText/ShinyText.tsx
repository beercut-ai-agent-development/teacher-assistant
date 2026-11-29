// React Bits «ShinyText» (TS-CSS variant), written out by hand after the published component
// rather than fetched from the registry; see ../LICENSE.md. A highlight runs across the text
// while it is shown.
import type { CSSProperties } from 'react';
import './ShinyText.css';

interface ShinyTextProps {
  text: string;
  disabled?: boolean;
  speed?: number;
  className?: string;
  /** Added for this project: the resting text colour and the colour of the highlight. */
  color?: string;
  shineColor?: string;
}

const ShinyText = ({ text, disabled = false, speed = 5, className = '', color, shineColor }: ShinyTextProps) => {
  const style = {
    animationDuration: `${speed}s`,
    // Added for this project: colours from the theme's palette instead of the fixed greys.
    ...(color ? { '--shiny-text-color': color } : {}),
    ...(shineColor ? { '--shiny-text-shine': shineColor } : {}),
  } as CSSProperties;
  return (
    <span className={`shiny-text ${disabled ? 'disabled' : ''} ${className}`} style={style}>
      {text}
    </span>
  );
};

export default ShinyText;
