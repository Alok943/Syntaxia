import { createContext, useContext } from "react";
import { services } from "./index.js";

/**
 * Components read their service container from context. The default is the container chosen at
 * startup. The interview walkthrough supplies its own in-memory container to its subtree.
 */
export const ServicesContext = createContext(services);
export const useServices = () => useContext(ServicesContext);
