import React, {forwardRef, useCallback, useImperativeHandle, useRef, useState} from 'react';

export interface TvSafeInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'readOnly'> {
  /**
   * Input mode used once the user explicitly clicks or presses OK/Enter on the box.
   * While merely focused via D-Pad arrows, inputMode stays "none" and readOnly stays true
   * so Android TV never pops up the virtual keyboard unexpectedly.
   */
  activeInputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  /**
   * When true (default for search boxes), pressing Enter while editing exits edit mode
   * and hides the virtual keyboard without submitting a parent form.
   */
  blurOnEnter?: boolean;
}

export const TvSafeInput = forwardRef<HTMLInputElement, TvSafeInputProps>(
  function TvSafeInput(
    {
      activeInputMode,
      blurOnEnter = false,
      className = '',
      onClick,
      onBlur,
      onKeyDown,
      inputMode,
      autoFocus: _ignoredAutoFocus,
      ...rest
    },
    forwardedRef
  ) {
    const innerRef = useRef<HTMLInputElement | null>(null);
    useImperativeHandle(forwardedRef, () => innerRef.current as HTMLInputElement);

    const [isEditing, setIsEditing] = useState(false);

    const unlockAndFocus = useCallback(() => {
      setIsEditing(true);
      requestAnimationFrame(() => {
        const el = innerRef.current;
        if (!el) return;
        el.focus();
        try {
          const len = el.value.length;
          el.setSelectionRange(len, len);
        } catch {
          // Ignore for input types that do not support selection ranges
        }
      });
    }, []);

    const handleClick = (e: React.MouseEvent<HTMLInputElement>) => {
      if (!isEditing) {
        unlockAndFocus();
      }
      onClick?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      setIsEditing(false);
      onBlur?.(e);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      const isOkKey =
        e.key === 'Enter' ||
        e.key === 'NumpadEnter' ||
        e.key === 'Select' ||
        e.keyCode === 23 ||
        e.keyCode === 66;

      if (!isEditing && isOkKey) {
        e.preventDefault();
        e.stopPropagation();
        unlockAndFocus();
        return;
      }

      if (isEditing && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsEditing(false);
        innerRef.current?.blur();
        return;
      }

      if (isEditing && blurOnEnter && isOkKey) {
        e.preventDefault();
        setIsEditing(false);
        innerRef.current?.blur();
        return;
      }

      onKeyDown?.(e);
    };

    return (
      <input
        ref={innerRef}
        {...rest}
        readOnly={!isEditing}
        inputMode={isEditing ? activeInputMode || inputMode || 'text' : 'none'}
        data-tv-editing={isEditing ? 'true' : 'false'}
        onClick={handleClick}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className={`tv-focus ${className}`}
      />
    );
  }
);
