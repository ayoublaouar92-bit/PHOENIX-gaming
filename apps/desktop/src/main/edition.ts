import { app } from "electron";

export const MANAGER_TEST_NAME = "Noxus Arena Manager Test";
export const MANAGER_TEST_APP_ID = "com.noxus.arena.manager.test";

export function isManagerTestEdition() {
  return app.isPackaged &&
    [MANAGER_TEST_NAME, "noxus-arena-manager-test"].includes(app.getName());
}
