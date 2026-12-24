import React, { useRef } from "react";
import { menuBackdrop, menuItem, menuPopover } from "./appStyles";
import {
  computePopoverPosition,
  MANUAL_POPOVER_ATTR,
  topLayerPopoverStyle,
  usePopoverMeasure,
} from "./popoverPosition";

export const YoutubeMenuPopover: React.FC<{
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onThumbnail: () => void;
  onSeo: () => void;
}> = ({ anchorRef, onClose, onThumbnail, onSeo }) => {
  const popoverRef = useRef<HTMLDivElement>(null);
  const pos = usePopoverMeasure(
    popoverRef,
    {
      open: true,
      topLayer: true,
      listenScroll: true,
      measure: (targetEl) => {
        const anchorEl = anchorRef.current;
        if (!anchorEl) return null;
        const rect = targetEl.getBoundingClientRect();
        return computePopoverPosition({
          anchor: anchorEl.getBoundingClientRect(),
          popover: {
            width: targetEl.offsetWidth || rect.width || 150,
            height: targetEl.scrollHeight || rect.height || 80,
          },
          viewport: { width: window.innerWidth, height: window.innerHeight },
          gap: 4,
        });
      },
    },
    [anchorRef],
  );

  return (
    <>
      <div role="presentation" style={menuBackdrop} onMouseDown={onClose} />
      <div
        ref={popoverRef}
        {...MANUAL_POPOVER_ATTR}
        className="clipyk-popover clipyk-top-popover"
        style={topLayerPopoverStyle(pos, menuPopover)}
        role="menu"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <button
          data-testid="youtube-menu-thumbnail"
          className="clipyk-menu-item"
          style={menuItem}
          role="menuitem"
          onClick={onThumbnail}
        >
          Thumbnail
        </button>
        <button
          data-testid="youtube-menu-seo"
          className="clipyk-menu-item"
          style={menuItem}
          role="menuitem"
          onClick={onSeo}
        >
          SEO metadata
        </button>
      </div>
    </>
  );
};
