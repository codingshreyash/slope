'use client';

import { useFormStatus } from 'react-dom';

/**
 * A switch, submitted as a form.
 *
 * It is a submit button inside a form whose action is a server action, so it
 * works before hydration and needs no client state machine. The only thing
 * JavaScript adds is the optimistic flip: while the action is in flight the
 * knob has already moved, because a switch that waits for a round trip before
 * acknowledging a tap feels broken even when it is fast.
 */
export function Switch({
  checked,
  label,
  size = 'md',
  disabled = false,
}: {
  checked: boolean;
  /** Describes the setting, not the state: "Leave out of cash flow". */
  label: string;
  /** `md` is the phone's 46×28; `sm` is the laptop's 42×26. */
  size?: 'sm' | 'md';
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  // In flight, the switch is already where the tap put it.
  const on = pending ? !checked : checked;

  const track = size === 'sm' ? 'h-[26px] w-[42px]' : 'h-7 w-[46px]';
  const knob = size === 'sm' ? 'size-[22px]' : 'size-6';
  const travel = size === 'sm' ? 'left-[18px]' : 'left-[20px]';

  return (
    <button
      type="submit"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      className={`relative shrink-0 rounded-full transition-colors ${track} ${
        on ? 'bg-positive' : 'bg-inactive'
      } ${disabled ? 'opacity-45' : ''}`}
    >
      <span
        aria-hidden
        className={`absolute top-0.5 rounded-full bg-white transition-[left] duration-150 ${knob} ${
          on ? travel : 'left-0.5'
        }`}
      />
    </button>
  );
}

/**
 * A settings row whose control is a switch: label and explanation left, the
 * switch hard right, a hairline above.
 */
export function SwitchRow({
  title,
  detail,
  children,
  className = '',
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  /** The form wrapping the Switch. */
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex items-center justify-between gap-3 border-t border-hairline py-3 ${className}`}>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body text-text">{title}</span>
        {detail && <span className="text-secondary text-text-muted">{detail}</span>}
      </span>
      {children}
    </div>
  );
}
