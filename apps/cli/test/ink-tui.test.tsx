import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "ink-testing-library";
import { MainMenuView } from "../src/ui/ink/MainMenuApp";
import { ProduceWizardView, type ProduceWizardSelection } from "../src/ui/ink/ProduceWizardApp";
import { RenderHudView, StageMonitorView } from "../src/ui/ink/RenderDashboardApp";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

async function press(stdin: { write: (data: string) => void }, data: string): Promise<void> {
  stdin.write(data);
  await tick();
}

describe("Ink MainMenuView", () => {
  it("renders all five commands and selects via arrow keys + Enter", async () => {
    const onSelect = vi.fn();
    const onCancel = vi.fn();
    const { lastFrame, stdin, unmount } = render(
      <MainMenuView onSelect={onSelect} onCancel={onCancel} />,
    );
    await tick();

    const frame = lastFrame() ?? "";
    expect(frame).toContain("Produce a video");
    expect(frame).toContain("Combine & produce");
    expect(frame).toContain("Edit a produced project");
    expect(frame).toContain("Set up your install");
    expect(frame).toContain("Check what's missing");

    await press(stdin, "\x1B[B"); // Down arrow -> Combine & produce
    await press(stdin, "\r"); // Enter

    expect(onSelect).toHaveBeenCalledWith("combine");
    expect(onCancel).not.toHaveBeenCalled();
    unmount();
  });

  it("supports number hotkeys and Escape cancellation", async () => {
    const onSelect = vi.fn();
    const onCancel = vi.fn();
    const first = render(<MainMenuView onSelect={onSelect} onCancel={onCancel} />);
    await tick();
    await press(first.stdin, "3");
    expect(onSelect).toHaveBeenCalledWith("edit");
    first.unmount();

    const second = render(<MainMenuView onSelect={onSelect} onCancel={onCancel} />);
    await tick();
    await press(second.stdin, "\x1B");
    expect(onCancel).toHaveBeenCalledTimes(1);
    second.unmount();
  });
});

describe("Ink ProduceWizardView", () => {
  it("walks through all steps including graphics intent, extras toggle, and launch", async () => {
    let result: ProduceWizardSelection | null = null;
    const onCancel = vi.fn();
    const { lastFrame, stdin, unmount } = render(
      <ProduceWizardView
        inputPath="/tmp/demo.mp4"
        outPath="/tmp/demo-produced.mp4"
        onComplete={(sel) => {
          result = sel;
        }}
        onCancel={onCancel}
      />,
    );
    await tick();

    expect(lastFrame()).toContain("demo.mp4");
    expect(lastFrame()).toContain("Choose video shape");

    // Step 1: Aspect -> Down to 16:9, Enter
    await press(stdin, "\x1B[B");
    await press(stdin, "\r");
    expect(lastFrame()).toContain("Choose resolution");
    expect(lastFrame()).toContain("16:9");

    // Step 2: Resolution -> Down to 720p, Enter
    await press(stdin, "\x1B[B");
    await press(stdin, "\r");
    expect(lastFrame()).toContain("How hard should it cut?");

    // Step 3: Cleanup -> default cursor at standard (index 2); move to tight (index 4)
    await press(stdin, "\x1B[B");
    await press(stdin, "\x1B[B");
    await press(stdin, "\r");
    expect(lastFrame()).toContain("Plan title cards and graphics with an LLM?");

    // Step 4: Graphics -> Down to Yes, Enter -> Intent step
    await press(stdin, "\x1B[B");
    await press(stdin, "\r");
    expect(lastFrame()).toContain("What is the video about?");

    // Intent text input
    await press(stdin, "agents demo");
    await press(stdin, "\r");
    expect(lastFrame()).toContain("Extras and polish");

    // Step 5: Extras -> sourceFit and jumpCutsOff are selected by default (2 selected);
    // toggle first item (graphicsClip) with Space -> 3 selected, then Enter
    expect(lastFrame()).toContain("2 selected");
    await press(stdin, " ");
    expect(lastFrame()).toContain("3 selected");
    await press(stdin, "\r");
    expect(lastFrame()).toContain("Render now, or review the cut first?");

    // Step 6: Launch -> Down to Render now, Enter
    await press(stdin, "\x1B[B");
    await press(stdin, "\r");

    expect(onCancel).not.toHaveBeenCalled();
    expect(result).toEqual({
      aspect: "16:9",
      resolution: "720",
      cleanup: "tight",
      graphics: true,
      intent: "agents demo",
      chosenExtras: ["sourceFit", "jumpCutsOff", "graphicsClip"],
      review: false,
    });
    unmount();
  });

  it("supports stepping back with Escape and hides graphics-only extras when graphics is off", async () => {
    const onComplete = vi.fn();
    const onCancel = vi.fn();
    const { lastFrame, stdin, unmount } = render(
      <ProduceWizardView
        inputPath="/tmp/clip.mp4"
        outPath="/tmp/clip-out.mp4"
        onComplete={onComplete}
        onCancel={onCancel}
      />,
    );
    await tick();

    // Advance to resolution, then step back to aspect
    await press(stdin, "\r");
    expect(lastFrame()).toContain("Choose resolution");
    await press(stdin, "\x1B");
    expect(lastFrame()).toContain("Choose video shape");
    expect(onCancel).not.toHaveBeenCalled();

    // Advance through aspect -> resolution -> cleanup -> graphics (No) -> extras
    await press(stdin, "\r");
    await press(stdin, "\r");
    await press(stdin, "\r");
    await press(stdin, "\r"); // Graphics: No -> straight to Extras

    const extrasFrame = lastFrame() ?? "";
    expect(extrasFrame).toContain("Extras and polish");
    expect(extrasFrame).not.toContain("--clip");
    expect(extrasFrame).toContain("--source-fit contain");
    expect(extrasFrame).toContain("2 selected");

    // Toggling the first item (sourceFit) unchecks it -> 1 selected
    await press(stdin, " ");
    expect(lastFrame()).toContain("1 selected");
    unmount();
  });
  it("pre-fills cached intent, supports cursor editing, Ctrl+U clear, and multiline input", async () => {
    let result: ProduceWizardSelection | null = null;
    const onCancel = vi.fn();
    const { lastFrame, stdin, unmount } = render(
      <ProduceWizardView
        inputPath="/tmp/demo.mp4"
        outPath="/tmp/demo-out.mp4"
        initialIntent="Convex storage"
        onComplete={(sel) => {
          result = sel;
        }}
        onCancel={onCancel}
      />,
    );
    await tick();

    // Advance to graphics (Yes) -> intent step
    await press(stdin, "\r");
    await press(stdin, "\r");
    await press(stdin, "\r");
    await press(stdin, "\x1B[B");
    await press(stdin, "\r");

    const initialFrame = lastFrame() ?? "";
    expect(initialFrame).toContain("What is the video about?");
    expect(initialFrame).toContain("cached");
    expect(initialFrame).toContain("Convex storage");

    // Move left 7 chars (before "storage") and insert "file "
    for (let i = 0; i < 7; i++) await press(stdin, "\x1B[D");
    await press(stdin, "file ");
    // Jump to end with Ctrl+E and add a newline with Ctrl+J + second line
    await press(stdin, "\x05");
    await press(stdin, "\x0A");
    await press(stdin, "with Next.js uploads");
    expect(lastFrame()).toContain("Convex file storage");
    expect(lastFrame()).toContain("with Next.js uploads");

    // Move up with UpArrow and insert at line 1, then test Ctrl+U clear and re-type
    await press(stdin, "\x15"); // Ctrl+U clears
    expect(lastFrame()).toContain("educational video about agents");

    // Paste multiline text directly
    await press(stdin, "Line one topic\nLine two details");
    await press(stdin, "\r"); // Confirm intent -> extras
    expect(lastFrame()).toContain("Extras and polish");
    await press(stdin, "\r"); // -> review
    await press(stdin, "\r"); // -> Launch (Review)

    expect(result?.intent).toBe("Line one topic\nLine two details");
    unmount();
  });
});

describe("Ink StageMonitorView and RenderHudView", () => {
  it("renders stage monitor details across stage types", () => {
    const { lastFrame, unmount } = render(
      <StageMonitorView
        type="whisper"
        title="Transcribe"
        subtitle="Decoding audio chunks"
        frameIndex={2}
        elapsedSec={4.5}
      />,
    );
    const output = lastFrame() ?? "";
    expect(output).toContain("WHISPER ASR ENGINE");
    expect(output).toContain("Decoding audio chunks");
    expect(output).toContain("4.5s");
    expect(output.split("\n")).toHaveLength(1);
    expect(output).not.toContain("╭");
    unmount();
  });

  it("renders SMPTE timecode, progress, frames, and active scene in RenderHudView", () => {
    const { lastFrame, unmount } = render(
      <RenderHudView
        progress={0.5}
        totalDurationSec={60}
        elapsedSec={10}
        fps={30}
        aspect="9:16"
        sceneNames={["Hook", "KeyPoint", "Outro"]}
        frameCount={4}
        barWidth={20}
      />,
    );
    const output = lastFrame() ?? "";
    expect(output).toContain("FFMPEG RENDER ENGINE");
    expect(output).toContain("00:00:30:00");
    expect(output).toContain("00:01:00:00");
    expect(output).toContain("50.0%");
    expect(output).toContain("Frame 900/1800");
    expect(output).toContain("Scene 2/3: KeyPoint");
    expect(output).toContain("9:16");
    unmount();
  });
});
