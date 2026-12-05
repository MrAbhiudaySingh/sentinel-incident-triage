/** The product illustrations, drawn as isometric SVG so they follow the theme and can move. */
import { CSSProperties } from "react";

export type Scene = "topology" | "quiet" | "archive" | "broken";

const delay = (seconds: number): CSSProperties => ({ animationDelay: `${seconds}s` });

/** A server cube. (x, y) is the middle of its lid, a and b the lid's half width and half depth, h its height. */
function Server({ x, y, a = 57, b = 29, h = 80, order = 0 }: { x: number; y: number; a?: number; b?: number; h?: number; order?: number }) {
  const slot = h / 3;
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="drop" style={delay(order * 0.09)}>
        <path className="iso-top" d={`M0 ${-b}L${a} 0L0 ${b}L${-a} 0Z`} />
        <path className="iso-left" d={`M${-a} 0L0 ${b}V${b + h}L${-a} ${h}Z`} />
        <path className="iso-right" d={`M0 ${b}L${a} 0V${h}L0 ${b + h}Z`} />
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect className="iso-vent" transform={`matrix(1 ${b / a} 0 1 ${-a} 0)`} x={a * 0.13} y={slot * i + slot * 0.3} width={a * 0.68} height={slot * 0.42} />
            <g transform={`matrix(1 ${-b / a} 0 1 0 ${b})`}>
              <rect className="iso-slot" x={a * 0.13} y={slot * i + slot * 0.26} width={a * 0.74} height={slot * 0.46} />
              <circle className="led" style={delay(order * 0.31 + i * 0.47)} cx={a * 0.76} cy={slot * i + slot * 0.49} r={Math.max(2, a * 0.038)} />
            </g>
          </g>
        ))}
      </g>
    </g>
  );
}

function Database({ x, y, order }: { x: number; y: number; order: number }) {
  const disc = (top: number) => (
    <g key={top}>
      <path className="iso-shade" d={`M-39 ${top}V${top + 21}A39 15 0 0 0 39 ${top + 21}V${top}Z`} />
      <ellipse className="iso-pale" cy={top} rx={39} ry={15} />
    </g>
  );
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className="drop" style={delay(order * 0.09)}>
        <path className="iso-slot" d="M-32 20V56A32 12 0 0 0 32 56V20Z" />
        {[56, 28, 0].map(disc)}
      </g>
    </g>
  );
}

/** A conduit, plus the pulses of data travelling along it. */
function Pipe({ d, live = false, start = 0 }: { d: string; live?: boolean; start?: number }) {
  return (
    <>
      <path className={live ? "pipe live" : "pipe"} d={d} />
      <path className={live ? "packet on-live" : "packet"} d={d} pathLength={100} style={delay(start)} />
    </>
  );
}

function Topology() {
  return (
    <>
      <Pipe d="M178 205H262" live />
      <Pipe d="M300 205H358V129Q358 119 368 119H420" start={0.5} />
      <Pipe d="M300 205H358V275Q358 285 368 285H420" start={0.5} />
      <Pipe d="M490 117H533Q543 117 543 127V199H600" start={1} />
      <Pipe d="M490 283H533Q543 283 543 273V199H600" start={1} />
      <Pipe d="M670 197H765" start={1.5} />
      <Pipe d="M800 197H925" live start={2} />
      <Server x={127} y={158} order={0} />
      <Database x={279} y={165} order={1} />
      <Server x={453} y={78} a={54} b={28} h={72} order={2} />
      <Server x={453} y={244} a={54} b={28} h={72} order={3} />
      <Server x={631} y={158} order={4} />
      <Database x={781} y={157} order={5} />
      <g className="drop" style={delay(0.54)}>
        <path className="iso-pale" d="M962 174L1048 214L962 258L877 213Z" />
        <path className="iso-shade" d="M877 213L962 258V272L877 227Z" />
        <path className="iso-shade deep" d="M962 258L1048 214V228L962 272Z" />
      </g>
      <g className="bob"><Server x={963} y={125} a={59} b={30} h={86} order={7} /></g>
    </>
  );
}

function Quiet() {
  return (
    <>
      <Pipe d="M1350 201H1530" live />
      <Pipe d="M1600 201H1775" live start={1.3} />
      {[1312, 1558, 1807].map((x, i) => <Server key={x} x={x} y={152} a={64} b={32} h={92} order={i * 2} />)}
    </>
  );
}

function Archive() {
  return (
    <>
      <path className="iso-vent" d="M313 515L457 429L797 535L640 640Z" />
      <path className="iso-left" d="M313 515L457 429V560L313 645Z" />
      <path className="iso-right" d="M457 429L797 535V610L457 505Z" />
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(${i * 40} ${i * 13.5})`}>
          <g className="drop" style={delay(0.15 + i * 0.12)}>
            <path className="iso-pale" d="M353 502L441 451L466 463L378 514Z" />
            <path className="iso-shade" d="M353 502L378 514V610L353 600Z" />
            <path className="iso-pale dim" d="M378 514L466 463V560L378 610Z" />
          </g>
        </g>
      ))}
      <g className="drop" style={delay(0.55)}>
        <g className="bob">
          <path className="iso-accent" d="M493 468L581 411L608 420L526 481Z" />
          <path className="iso-accent deep" d="M493 468L526 481V622L493 610Z" />
          <path className="iso-pale" d="M526 481L614 423V562L526 622Z" />
          <path className="iso-shine" d="M507 466L584 417L595 420L517 470Z" />
        </g>
      </g>
      {[[548, 580], [588, 593], [626, 605]].map(([x, y], i) => (
        <g key={x} className="drop" style={delay(0.7 + i * 0.1)}><path className="iso-divider" d={`M${x} ${y}L${x + 105} ${y - 62}V${y + 26}L${x} ${y + 76}Z`} /></g>
      ))}
      <path className="iso-right" d="M640 625L797 535V668L640 767Z" />
      <path className="iso-left" d="M313 515L322 520V660L313 657Z" />
      <path className="iso-shade" d="M322 558L632 655V764L322 658Z" />
      <path className="iso-vent" d="M441 630L507 651V669L441 648Z" />
      <path className="iso-slot" d="M447 640L507 659V669L447 650Z" />
    </>
  );
}

function Broken() {
  return (
    <>
      <path className="pipe" d="M1335 589H1548" />
      <path className="packet" d="M1335 589H1548" pathLength={100} />
      <Server x={1270} y={520} a={86} b={43} h={126} />
      <circle className="ping" cx={1549} cy={589} r={18} />
      <circle className="iso-accent" cx={1549} cy={589} r={18} />
      <g className="drift"><Server x={1755} y={520} a={86} b={43} h={126} order={3} /></g>
    </>
  );
}

const SCENES: Record<Scene, { box: string; label: string; draw: () => React.JSX.Element }> = {
  topology: { box: "60 40 1000 312", label: "Services and databases joined by conduits, with data flowing towards one raised server", draw: Topology },
  quiet: { box: "1235 105 650 185", label: "Three servers joined by a calm, steady connection", draw: Quiet },
  archive: { box: "300 398 510 380", label: "An open archive drawer of documents with one lifted out", draw: Archive },
  broken: { box: "1170 462 685 245", label: "A connection from one server that stops short of another", draw: Broken },
};

export function Illustration({ scene, decorative = false }: { scene: Scene; decorative?: boolean }) {
  const { box, label, draw: Draw } = SCENES[scene];
  return (
    <svg className={`iso ${scene}`} viewBox={box} {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": label })}>
      <Draw />
    </svg>
  );
}
