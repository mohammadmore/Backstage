import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { toEnDigits, toPersianNum } from '../lib/utils';

/** فقط ارقام (با پذیرش ارقام فارسی/عربی) و در صورت نیاز یک ممیز */
const strip = (raw, decimal) => {
  const s = toEnDigits(raw).replace(decimal ? /[^\d.]/g : /\D/g, '');
  const i = decimal ? s.indexOf('.') : -1;
  return i === -1 ? s : s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, '');
};
const clean = (raw, decimal) => strip(raw, decimal).replace(/^0+(?=\d)/, '');

/** نمایش: ارقام فارسی و (برای مبالغ) جداکننده هزارگان */
const display = (v, money) => {
  if (v === null || v === undefined || v === '') return '';
  let s = String(v);
  if (money) {
    const [int, frac] = s.split('.');
    s = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac !== undefined ? '.' + frac : '');
  }
  return toPersianNum(s).replace(/,/g, '٬').replace(/\./g, '٫');
};

/** مقدار ذخیره‌شده دیتابیس (مثلاً "1500000.00") => رشته تمیز */
const fromDb = (v, decimal) => {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (isNaN(n)) return '';
  return decimal ? String(n) : String(Math.trunc(n));
};

/**
 * مکان‌نما هنگام ویرایش وسط عدد سر جایش می‌ماند.
 * چون متن نمایش‌داده‌شده با متن تایپ‌شده فرق دارد (رقم فارسی و جداکننده)، مرورگر مکان‌نما را به انتهای
 * فیلد می‌برد و رقم بعدی جای اشتباه می‌نشیند؛ پس جای آن بر حسب تعداد رقم‌های قبلش نگه داشته می‌شود.
 */
function useCaret(shown, decimal, emit) {
  const el = useRef(null);
  const digitsBefore = useRef(null);
  const [, rerender] = useState(0);

  const onChange = (e) => {
    const raw = e.target.value;
    const caret = e.target.selectionStart ?? raw.length;
    let next = clean(raw, decimal);
    let before = Math.max(0, next.length - (strip(raw, decimal).length - strip(raw.slice(0, caret), decimal).length));
    // پاک کردن جداکننده هزارگان یعنی پاک کردن رقم کنار آن؛ وگرنه کلید Backspace بی‌اثر می‌ماند
    if (raw.length === shown.length - 1 && next === clean(shown, decimal)) {
      const type = e.nativeEvent.inputType;
      if (type === 'deleteContentBackward' && before > 0) { before -= 1; next = clean(next.slice(0, before) + next.slice(before + 1), decimal); }
      else if (type === 'deleteContentForward') next = clean(next.slice(0, before) + next.slice(before + 1), decimal);
    }
    digitsBefore.current = before;
    rerender((n) => n + 1);
    emit(next);
  };

  useLayoutEffect(() => {
    const n = digitsBefore.current;
    digitsBefore.current = null;
    if (n === null || !el.current || document.activeElement !== el.current) return;
    let pos = 0;
    for (let left = n; left > 0 && pos < shown.length; pos++) if (shown[pos] !== '٬') left -= 1;
    el.current.setSelectionRange(pos, pos);
  });

  return [el, onChange];
}

/**
 * ورودی عددی کنترل‌شده. با صفحه‌کلید فارسی کار می‌کند، ارقام را فارسی نمایش می‌دهد
 * و در حالت money جداکننده هزارگان دارد. مقدار خروجی همیشه رشته انگلیسی تمیز است.
 */
export function NumInput({ value, onChange, decimal = false, money = false, inputRef, className = '', ...rest }) {
  const dec = decimal || money;
  const shown = display(value, money);
  const [el, onInput] = useCaret(shown, dec, onChange);
  const setRef = useCallback((node) => {
    el.current = node;
    if (typeof inputRef === 'function') inputRef(node); else if (inputRef) inputRef.current = node;
  }, [inputRef]);
  return (
    <input
      ref={setRef}
      type="text"
      inputMode={dec ? 'decimal' : 'numeric'}
      autoComplete="off"
      value={shown}
      onChange={onInput}
      className={className}
      {...rest}
    />
  );
}

/**
 * ورودی عددی که هنگام خروج از فیلد (یا Enter) ذخیره می‌شود و وضعیت ذخیره را نشان می‌دهد.
 * onCommit باید Promise برگرداند (truthy = موفق).
 */
export function CommitNumInput({ value, onCommit, decimal = false, money = false, className = '', label, ...rest }) {
  const dec = decimal || money;
  const [local, setLocal] = useState(fromDb(value, dec));
  const [status, setStatus] = useState(''); // saving | saved | error
  const shown = display(local, money);
  const [el, onInput] = useCaret(shown, dec, (v) => { setLocal(v); setStatus(''); });
  useEffect(() => { setLocal(fromDb(value, dec)); }, [value]);
  useEffect(() => { if (status === 'saved') { const t = setTimeout(() => setStatus(''), 1800); return () => clearTimeout(t); } }, [status]);

  const commit = async () => {
    if (local === fromDb(value, dec)) return;
    setStatus('saving');
    const ok = await onCommit(local);
    setStatus(ok ? 'saved' : 'error');
    if (!ok) setLocal(fromDb(value, dec));
  };
  return (
    <span className="relative block">
      <input
        ref={el}
        type="text"
        inputMode={dec ? 'decimal' : 'numeric'}
        autoComplete="off"
        aria-label={label}
        value={shown}
        onChange={onInput}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setLocal(fromDb(value, dec)); } }}
        className={className}
        {...rest}
      />
      {status && (
        <span className={`absolute -top-2 -left-2 text-[10px] font-bold px-1.5 py-0.5 rounded-md shadow ${status === 'saving' ? 'bg-slate-500 text-white' : status === 'saved' ? 'bg-emerald-500 text-white' : 'bg-red-500 text-white'}`} role="status">
          {status === 'saving' ? '...' : status === 'saved' ? '✓ ذخیره شد' : 'خطا'}
        </span>
      )}
    </span>
  );
}
