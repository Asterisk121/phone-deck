import { createContext } from 'react';

/**
 * Whether the page a widget sits on is the one on screen. Arranged pages stay built while another page is shown
 * (so a swipe does not rebuild the whole page); widgets that poll the PC or stream video pause while this is false.
 */
export const PageActive = createContext(true);
