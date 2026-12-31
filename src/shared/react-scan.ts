import { scan } from "react-scan";

const skipReactGrabVersionRequest = { __REACT_GRAB__: true };

Object.assign(globalThis, skipReactGrabVersionRequest);
scan();
