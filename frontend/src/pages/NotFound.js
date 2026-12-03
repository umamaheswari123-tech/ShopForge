import React from "react";
import { Link } from "react-router-dom";

const NotFound = () => (
  <div className="state-box">
    <h2>404 - Page not found</h2>
    <Link to="/">Go to home</Link>
  </div>
);

export default NotFound;
