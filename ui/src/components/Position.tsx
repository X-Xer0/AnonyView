import { ChevronLeft, ChevronRight } from "./Icons";

interface Props {
  noun: string;
  index: number;
  total: number;
  move: (step: number) => void;
}

export function Position({ noun, index, total, move }: Props) {
  return (
    <div className="position">
      <button type="button" aria-label={`Previous ${noun}`} aria-disabled={index === 0} onClick={() => index > 0 && move(-1)}>
        <ChevronLeft />
      </button>
      <span role="status" aria-atomic="true">{index + 1} of {total}</span>
      <button type="button" aria-label={`Next ${noun}`} aria-disabled={index + 1 === total}
        onClick={() => index + 1 < total && move(1)}>
        <ChevronRight />
      </button>
    </div>
  );
}
