"use client";
import type { ProjectConfig, LedId, AnalogPin, ClockMhz } from "@/advanced/config";
import { checkConfig } from "@/advanced/config";

/** CubeMX-style forms: each section switches on a peripheral and sets its parameters. */
export function Configurator({ config, onChange }: { config: ProjectConfig; onChange: (c: ProjectConfig) => void }) {
  const set = (patch: (c: ProjectConfig) => void) => {
    const next = structuredClone(config);
    patch(next);
    onChange(next);
  };
  const issues = checkConfig(config);
  return (
    <div className="configurator">
      <section>
        <h3>System clock</h3>
        <div className="row">
          {([16, 96, 216] as ClockMhz[]).map((m) => (
            <label key={m} className="check-label">
              <input type="radio" name="clock" checked={(config.clock?.mhz ?? 16) === m} onChange={() => set((c) => { c.clock = { mhz: m }; })} />
              {m} MHz <span className="small muted">({m === 16 ? "HSI, as after reset" : m === 96 ? "HSE + PLL" : "HSE + PLL + over-drive, full speed"})</span>
            </label>
          ))}
        </div>
        <p className="small muted">Every peripheral below is timed from this clock: the generated code works out the baud rate, timer prescalers and I2C timing from it. See it live in the Clocks tab.</p>
      </section>

      <section>
        <h3>LEDs (GPIO outputs)</h3>
        <div className="row">
          {(["LD1", "LD2", "LD3"] as LedId[]).map((l) => (
            <label key={l} className="check-label">
              <input type="checkbox" checked={config.leds[l]} onChange={(e) => set((c) => { c.leds[l] = e.target.checked; })} />
              {l} <span className="small muted">({l === "LD1" ? "PB0 green" : l === "LD2" ? "PB7 blue" : "PB14 red"})</span>
            </label>
          ))}
        </div>
      </section>

      <section>
        <h3>Button B1 (PC13)</h3>
        <div className="row">
          {(["off", "input", "interrupt"] as const).map((m) => (
            <label key={m} className="check-label">
              <input type="radio" name="button" checked={config.button === m} onChange={() => set((c) => { c.button = m; })} />
              {m === "off" ? "Not used" : m === "input" ? "Input (poll it)" : "Interrupt on press"}
            </label>
          ))}
        </div>
      </section>

      <section>
        <h3>USART3 (ST-LINK virtual COM port)</h3>
        <label className="check-label">
          <input type="checkbox" checked={config.uart.enabled} onChange={(e) => set((c) => { c.uart.enabled = e.target.checked; })} /> Enable
        </label>
        {config.uart.enabled && (
          <div className="row">
            <label className="small">
              Baud{" "}
              <select value={config.uart.baud} onChange={(e) => set((c) => { c.uart.baud = Number(e.target.value); })}>
                {[9600, 19200, 38400, 57600, 115200, 230400, 921600].map((b) => <option key={b}>{b}</option>)}
              </select>
            </label>
            <label className="check-label">
              <input type="checkbox" checked={config.uart.rxInterrupt} onChange={(e) => set((c) => { c.uart.rxInterrupt = e.target.checked; })} /> Receive interrupt
            </label>
            <label className="check-label">
              <input type="checkbox" checked={!!config.uart.dmaTx} onChange={(e) => set((c) => { c.uart.dmaTx = e.target.checked; })} /> Send with DMA <span className="small muted">(DMA1 stream 3, channel 4)</span>
            </label>
          </div>
        )}
      </section>

      <section>
        <h3>Tick timer (TIM2 interrupt)</h3>
        <label className="check-label">
          <input type="checkbox" checked={config.tick.enabled} onChange={(e) => set((c) => { c.tick.enabled = e.target.checked; })} /> Enable
        </label>
        {config.tick.enabled && (
          <label className="small">
            Every{" "}
            <input type="number" min={1} max={60000} value={config.tick.periodMs} onChange={(e) => set((c) => { c.tick.periodMs = Number(e.target.value); })} style={{ width: 90 }} /> ms
          </label>
        )}
      </section>

      <section>
        <h3>Input capture (TIM2 channel 1 on PA0)</h3>
        <label className="check-label">
          <input type="checkbox" checked={!!config.capture?.enabled} onChange={(e) => set((c) => { c.capture = { enabled: e.target.checked }; })} /> Enable
          <span className="small muted"> Measure when edges arrive, to 1 µs. Uses TIM2, so not together with the tick timer.</span>
        </label>
      </section>

      <section>
        <h3>PWM output</h3>
        <label className="check-label">
          <input type="checkbox" checked={config.pwm.enabled} onChange={(e) => set((c) => { c.pwm.enabled = e.target.checked; })} /> Enable
        </label>
        {config.pwm.enabled && (
          <div className="row">
            <label className="small">
              Pin{" "}
              <select value={config.pwm.led} onChange={(e) => set((c) => { c.pwm.led = e.target.value as "LD1" | "LD2"; })}>
                <option value="LD1">LD1 (PB0, TIM3 CH3)</option>
                <option value="LD2">LD2 (PB7, TIM4 CH2)</option>
              </select>
            </label>
            <label className="small">
              Frequency{" "}
              <input type="number" min={16} max={100000} value={config.pwm.freqHz} onChange={(e) => set((c) => { c.pwm.freqHz = Number(e.target.value); })} style={{ width: 90 }} /> Hz
            </label>
          </div>
        )}
      </section>

      <section>
        <h3>ADC1</h3>
        <label className="check-label">
          <input type="checkbox" checked={config.adc.enabled} onChange={(e) => set((c) => { c.adc.enabled = e.target.checked; })} /> Enable
        </label>
        {config.adc.enabled && (
          <label className="small">
            Input{" "}
            <select value={config.adc.pin} onChange={(e) => set((c) => { c.adc.pin = e.target.value as AnalogPin; })}>
              <option value="A0">A0 (PA3, channel 3)</option>
              <option value="A1">A1 (PC0, channel 10)</option>
              <option value="A2">A2 (PC3, channel 13)</option>
            </select>
          </label>
        )}
      </section>

      <section>
        <h3>I2C1 (PB8 SCL, PB9 SDA, 100 kHz)</h3>
        <label className="check-label">
          <input type="checkbox" checked={config.i2c.enabled} onChange={(e) => set((c) => { c.i2c.enabled = e.target.checked; })} /> Enable
        </label>
      </section>

      {issues.length > 0 && (
        <div className="issues">
          {issues.map((i, k) => <div key={k} className={`note ${i.level === "error" ? "error" : i.level === "warn" ? "warn" : "info"} small`}>{i.text}</div>)}
        </div>
      )}
    </div>
  );
}
