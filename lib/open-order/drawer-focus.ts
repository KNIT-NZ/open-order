/**
 * Keyboard and focus rules for the search results drawer. Kept free of React
 * and the DOM globals so the rules can be tested without a browser.
 */

export type FocusableLike = {
  focus: (options?: { preventScroll?: boolean }) => void;
  isConnected?: boolean;
};

export type ContainerLike<T> = {
  contains(other: T): boolean;
};

/** Props that hide the closed drawer from both assistive tech and keyboard focus. */
export function drawerHiddenProps(isOpen: boolean): {
  "aria-hidden": boolean;
  inert: boolean;
} {
  return { "aria-hidden": !isOpen, inert: !isOpen };
}

/** Escape closes the drawer unless another handler already took the key. */
export function isDrawerCloseKey(event: {
  key: string;
  defaultPrevented?: boolean;
  isComposing?: boolean;
}): boolean {
  return event.key === "Escape" && !event.defaultPrevented && !event.isComposing;
}

/**
 * Focus moves into the drawer once per citation navigation, so a later
 * "Load more" or re-render does not pull focus back to the card.
 */
export function shouldMoveDrawerFocus(
  navigationSerial: number,
  lastMovedSerial: number | null,
): boolean {
  return navigationSerial > 0 && navigationSerial !== lastMovedSerial;
}

/** Move focus to the cited card, or to the drawer heading when there is no card. */
export function moveFocusIntoDrawer(
  target: FocusableLike | null | undefined,
  heading: FocusableLike | null | undefined,
): FocusableLike | null {
  const next = target ?? heading ?? null;
  next?.focus({ preventScroll: true });
  return next;
}

/**
 * The element that opened the drawer gets focus back on close. An element
 * that has left the page, or sits inside the drawer that is closing, is
 * skipped in favour of the drawer toggle.
 */
export function drawerReturnFocusTarget<T extends FocusableLike>(
  invoker: T | null | undefined,
  drawer: ContainerLike<T> | null | undefined,
  fallback: T | null | undefined,
): T | null {
  if (invoker && invoker.isConnected !== false && !drawer?.contains(invoker)) {
    return invoker;
  }
  return fallback ?? null;
}

export function returnFocusFromDrawer<T extends FocusableLike>(
  invoker: T | null | undefined,
  drawer: ContainerLike<T> | null | undefined,
  fallback: T | null | undefined,
): T | null {
  const target = drawerReturnFocusTarget(invoker, drawer, fallback);
  target?.focus();
  return target;
}
