import type { LaunchOptions, Page } from "playwright-core";

export const noteReturns = async (page: Page) =>
  page.addInitScript(
    'addEventListener("pageshow", ({ persisted }) => { sessionStorage.setItem("returns", (sessionStorage.getItem("returns") ?? "") + location.pathname + " " + persisted + ";"); });',
  );

export const FROM_MEMORY: LaunchOptions = {
  channel: "chromium",
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
};

export async function picturesDuring(page: Page, act: () => Promise<void>) {
  const recorder = await page.context().newCDPSession(page);
  const pictures: string[] = [];
  const ended = Promise.withResolvers<undefined>();
  recorder.on("Tracing.dataCollected", ({ value }) => {
    for (const { name, args } of value as {
      name?: unknown;
      args?: { snapshot?: string };
    }[]) {
      if (name === "Screenshot" && args?.snapshot !== undefined) {
        pictures.push(args.snapshot);
      }
    }
  });
  recorder.on("Tracing.tracingComplete", () => {
    ended.resolve(undefined);
  });
  await recorder.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: {
      includedCategories: ["disabled-by-default-devtools.screenshot"],
    },
  });
  await act();
  await page.waitForTimeout(500);
  await recorder.send("Tracing.end");
  await ended.promise;
  const reader = await page.context().newPage();
  const areRed = await reader.evaluate<boolean[]>(`Promise.all(
    ${JSON.stringify(pictures)}.map(async (picture) => {
      const image = await createImageBitmap(await (await fetch("data:image/jpeg;base64," + picture)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
      canvas.drawImage(image, 0, 0);
      const { data } = canvas.getImageData(0, 0, image.width, image.height);
      return data.some((_, at) => at % 4 === 0 && data[at] > 200 && data[at + 1] < 90 && data[at + 2] < 90);
    }),
  )`);
  await reader.close();
  return areRed;
}
