import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MicCheckPanel } from "./MicCheckPanel";

type Fake = {
  getUserMedia: ReturnType<typeof vi.fn>;
  enumerateDevices: ReturnType<typeof vi.fn>;
};

function makeStream() {
  const track = {
    stop: vi.fn(),
    getSettings: () => ({ deviceId: "mic-1" }),
  };
  return { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
}

function installMediaDevices(fake: Fake) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: fake,
  });
}

function removeMediaDevices() {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: undefined,
  });
}

class FakeAudioContext {
  createMediaStreamSource() {
    return { connect: () => undefined };
  }
  createAnalyser() {
    return {
      fftSize: 512,
      connect: () => undefined,
      getByteTimeDomainData: (buffer: Uint8Array) => buffer.fill(128),
    };
  }
  close() {
    return Promise.resolve();
  }
}

function stubAudioContext() {
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
}

describe("MicCheckPanel", () => {
  beforeEach(() => {
    stubAudioContext();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    removeMediaDevices();
  });

  it("marks the browser as unsupported when mediaDevices is missing", () => {
    removeMediaDevices();
    render(<MicCheckPanel />);
    expect(screen.getByRole("alert")).toHaveTextContent(/cannot access the microphone/i);
  });

  it("requests permission and shows the level meter + device picker on grant", async () => {
    const user = userEvent.setup();
    installMediaDevices({
      getUserMedia: vi.fn(async () => makeStream()),
      enumerateDevices: vi.fn(async () => [
        { kind: "audioinput", deviceId: "mic-1", label: "Built-in mic", groupId: "", toJSON: () => ({}) },
        { kind: "audioinput", deviceId: "mic-2", label: "USB mic", groupId: "", toJSON: () => ({}) },
        { kind: "audiooutput", deviceId: "spk", label: "Speaker", groupId: "", toJSON: () => ({}) },
      ]) as never,
    });

    render(<MicCheckPanel />);
    await act(() => user.click(screen.getByRole("button", { name: /enable microphone/i })));

    expect(screen.getByText(/microphone ready/i)).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: /microphone input level/i })).toBeInTheDocument();

    const picker = screen.getByLabelText(/microphone$/i) as HTMLSelectElement;
    expect(picker).not.toBeDisabled();
    const options = Array.from(picker.options).map((option) => option.textContent);
    expect(options).toEqual(["Built-in mic", "USB mic"]);
    expect(picker.value).toBe("mic-1");
  });

  it("shows the denied panel and a retry button when permission is refused", async () => {
    const user = userEvent.setup();
    const getUserMedia = vi.fn(async () => {
      const error = new Error("Denied");
      error.name = "NotAllowedError";
      throw error;
    });
    installMediaDevices({ getUserMedia, enumerateDevices: vi.fn(async () => []) });

    render(<MicCheckPanel />);
    await act(() => user.click(screen.getByRole("button", { name: /enable microphone/i })));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/permission denied/i);
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    await act(() => user.click(screen.getByRole("button", { name: /try again/i })));
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("re-requests the stream when the user changes the device", async () => {
    const user = userEvent.setup();
    const getUserMedia = vi.fn(async () => makeStream());
    installMediaDevices({
      getUserMedia,
      enumerateDevices: vi.fn(async () => [
        { kind: "audioinput", deviceId: "mic-1", label: "Built-in mic", groupId: "", toJSON: () => ({}) },
        { kind: "audioinput", deviceId: "mic-2", label: "USB mic", groupId: "", toJSON: () => ({}) },
      ]) as never,
    });

    render(<MicCheckPanel />);
    await act(() => user.click(screen.getByRole("button", { name: /enable microphone/i })));
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    await act(() => user.selectOptions(screen.getByLabelText(/microphone$/i), "mic-2"));
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: { deviceId: { exact: "mic-2" } },
    });
  });
});
