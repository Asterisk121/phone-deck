/** What the Containers widget says when there is none to show: Docker being off is not the same as having no containers. */
export function noContainers(state: { dockerDown?: 'stopped' | 'missing' }): string {
  return state.dockerDown === 'missing' ? "Docker isn't installed" : state.dockerDown === 'stopped' ? "Docker isn't running" : 'No containers';
}

/** Docker's own words for how a container is, cut to what a tile has room for: "Up 3 hours (healthy)" is "Up 3 h", "Exited (0) 2 days ago" is "Exited". */
export function shortStatus(c: { running: boolean; status: string }): string {
  if (!c.running) return c.status.split(' ')[0]!;
  return c.status.replace(' (healthy)', '').replace(/ (?:About )?an? (?=minute|hour)/i, ' 1 ').replace('Less than a second', '1 second').replace(/ seconds?\b/, ' s').replace(/ minutes?\b/, ' min').replace(/ hours?\b/, ' h');
}
