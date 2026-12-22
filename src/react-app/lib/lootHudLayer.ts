export const MOBILE_ACTIVITY_QUERY = "(max-width: 720px)";
export const SECRET_PRIORITY_SELECTOR = '.activity-run-backdrop[data-secret-priority="true"]';

// A non-interactive manual popover normally keeps rewards above native dialogs.
// During mobile secret gameplay, demote it to a regular stacking context so
// the activity modal (and every hidden target) paints above its notifications.
export function setLootHudLayer(host:HTMLElement, behindSecret:boolean, reorder=false) {
  host.classList.toggle("is-behind-secret",behindSecret);
  if(behindSecret){
    try{if(host.matches(":popover-open"))host.hidePopover();}catch{/* unsupported popover */}
    host.removeAttribute("popover");
    return;
  }
  if(typeof host.showPopover!=="function")return;
  try{
    host.setAttribute("popover","manual");
    if(host.matches(":popover-open")){
      if(!reorder)return;
      host.hidePopover();
    }
    host.showPopover();
  }catch{
    // Keep the normal fixed-position HUD on browsers without usable popovers.
    host.removeAttribute("popover");
  }
}
