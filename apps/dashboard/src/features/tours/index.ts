/**
 * Task tours, for the rest of the app (documentation, empty states, 開始使用):
 * `startTour(id)`, `useTourAvailable(id)`, `<TourLink id>`; `?tour=<id>` on any page also starts one.
 */
export { tourAnchors, tourIds, tours, type TourId } from "./catalog";
export {
  setTourContext,
  startTour,
  tourSucceeded,
  tourAvailable,
  useTourActive,
  useTourAvailable,
} from "./store";
export { TourLink } from "./tour-link";
