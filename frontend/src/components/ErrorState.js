import React from "react";

const ErrorState = ({ message, onRetry }) => (
  <div className="state-box">
    <p className="error">{message}</p>
    {onRetry && <button onClick={onRetry}>Try again</button>}
  </div>
);

export default ErrorState;
