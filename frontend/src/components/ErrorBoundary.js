import React from "react";

// Prevents a render error from blanking the whole app
class ErrorBoundary extends React.Component {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err) {
    console.error(err);
  }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="state-box">
        <h2>Something went wrong</h2>
        <p>Please refresh the page. If it keeps happening, try again later.</p>
        <button onClick={() => (window.location.href = "/")}>Back to home</button>
      </div>
    );
  }
}

export default ErrorBoundary;
