/**
 * Hand-written to match ControlManifest.Input.xml.
 * `pcf-scripts build` regenerates this file from the manifest on every build;
 * the ComponentFramework namespace comes from @types/powerapps-component-framework.
 */

export interface PortfolioDataSet extends ComponentFramework.PropertyTypes.DataSet {}

export interface IInputs {
  portfolio: PortfolioDataSet;
}

export interface IOutputs {}
