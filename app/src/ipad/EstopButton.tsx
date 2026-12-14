/* The arm's E-STOP. It lives in the sidebar; while he answers a question the sidebar goes, so it floats in a corner
   instead (only when there is an arm to stop). A safety control never disappears with the chrome. */
export function EstopButton({ on, present, floating, onPress }: { on: boolean; present: boolean; floating?: boolean; onPress: () => void }) {
  if (floating && !present) return null;
  return (
    <button className={"ip-estop" + (floating ? " float" : "") + (on ? " on" : "")} disabled={!present} onClick={() => onPress()}>
      {on ? "RELEASE" : "E-STOP"}
    </button>
  );
}
