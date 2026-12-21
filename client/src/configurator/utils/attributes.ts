import type { Attribute } from "@ramen-suite/core";
import {
  attributeRefOf,
  getAttributeConfig,
  getOptions,
  getShapeProperties,
  getSystemAttributeScopes,
  getTypeRef,
  getValueType,
  isList,
  isProtectedAttribute,
  SYSTEM_ATTRIBUTE_TYPES,
  SYSTEM_ATTRIBUTES,
  type AttributeOwner,
  type ModelAnnotationShape,
  type ModelAttribute,
  type ModelContext,
  type SystemAttribute,
} from "../external";
/** An attribute an element declares itself */
export interface AttributeRow {
  attributeRef: string;
  name: string;
  /** The built-in type, e.g. `String` (the base type of a project data type) */
  type: string;
  /** Name of the project data type, e.g. `SicIsDeleted`; `undefined` for built-in types */
  dataTypeName?: string;
  /** The allowed values, `undefined` if the type has no literals */
  options?: string[];
  /** Cardinality, e.g. `0..1`, `1..*` */
  bounds: string;
  /** At least one value is required */
  isRequired: boolean;
  /** More than one value is allowed */
  isList: boolean;
  /** Read-only in the model */
  isReadOnly: boolean;
  /** Can't be mapped to a system attribute, see `isProtectedAttribute` */
  isProtected: boolean;
  /** The system attribute it is mapped to in the config */
  system?: SystemAttribute;
  /**
   * System attributes that can't be mapped to it: of another value type, or already mapped in a node type or shape it
   * belongs to
   */
  unavailableSystems: SystemAttribute[];
}

/**
 * The attributes an element declares itself.
 *
 * @param {ModelContext} context - The model context.
 * @param {AttributeOwner} owner - The node classifier or annotation shape.
 * @returns {AttributeRow[]} The attributes in model order.
 */
export function attributeRowsOf(context: ModelContext, owner: AttributeOwner): AttributeRow[] {
  const attributes: readonly Attribute[] = "properties" in owner ? owner.properties : owner.attributes;
  const ownerRef: string = `${owner.modelId}:${owner.id}`;
  const scopes: ModelAttribute[][] = getSystemAttributeScopes(context);

  return attributes
    .filter((attribute) => attribute.isKey !== true)
    .map((attribute) => {
      const attributeRef: string = `${owner.modelId}:${attribute.id}`;
      const typeRef: string = getTypeRef({ attribute, ownerRef });
      const upper: string = attribute.bounds.upperBound === -1 ? "*" : String(attribute.bounds.upperBound);
      const dataType = context.model.getDataType(typeRef);
      const type: string = dataType?.baseType ?? typeRef;

      return {
        attributeRef,
        name: attribute.name,
        type,
        dataTypeName: dataType && dataType.name !== type ? dataType.name : undefined,
        options: getOptions(context, { attribute, ownerRef })?.map(String),
        bounds: `${attribute.bounds.lowerBound}..${upper}`,
        isRequired: attribute.bounds.lowerBound >= 1,
        isList: attribute.bounds.upperBound !== 1,
        isReadOnly: attribute.isReadOnly === true,
        isProtected: isProtectedAttribute(context, { attribute, ownerRef }),
        system: getAttributeConfig(context, { attribute, ownerRef })?.system,
        unavailableSystems: unavailableSystemsOf(context, scopes, { attribute, ownerRef }),
      };
    });
}

/**
 * The system attributes mapped to other attributes in the scopes an attribute is in (see `getSystemAttributeScopes`),
 * so mapping one of them to it too would be a duplicate.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute[][]} scopes - The scopes of the model.
 * @param {string} attributeRef - The attribute.
 * @returns {SystemAttribute[]} The taken system attributes.
 */
function takenSystemsOf(context: ModelContext, scopes: ModelAttribute[][], attributeRef: string): SystemAttribute[] {
  return scopes
    .filter((scope) => scope.some((entry) => attributeRefOf(entry) === attributeRef))
    .flat()
    .filter((entry) => attributeRefOf(entry) !== attributeRef)
    .map((entry) => getAttributeConfig(context, entry)?.system)
    .filter((system): system is SystemAttribute => system !== undefined);
}

/**
 * The system attributes that can't be mapped to an attribute: those whose value type it doesn't have (all of them for a
 * list, see `SYSTEM_ATTRIBUTE_TYPES`) and those already taken in its scopes.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAttribute[][]} scopes - The scopes of the model.
 * @param {ModelAttribute} entry - The attribute.
 * @returns {SystemAttribute[]} The unavailable system attributes.
 */
function unavailableSystemsOf(context: ModelContext, scopes: ModelAttribute[][], entry: ModelAttribute): SystemAttribute[] {
  const valueType = getValueType(context, entry);
  const wrongType: SystemAttribute[] = SYSTEM_ATTRIBUTES.filter(
    (system) => isList(entry) || SYSTEM_ATTRIBUTE_TYPES[system] !== valueType,
  );

  return [...new Set([...wrongType, ...takenSystemsOf(context, scopes, attributeRefOf(entry))])];
}

/** A property of an annotation shape, as variants and math markers refer to it */
export interface VariantProperty {
  attributeRef: string;
  name: string;
  /** The allowed values, `undefined` if the property is not an enum */
  options?: string[];
}

/** A case of the styling: annotations whose attribute has a value; the default styling has none */
export interface StylingCase {
  attributeRef: string;
  value: string;
}

/**
 * The properties of an annotation shape with their options.
 *
 * @param {ModelContext} context - The model context.
 * @param {ModelAnnotationShape} shape - The shape.
 * @returns {VariantProperty[]} The properties in model order.
 */
export function variantPropertiesOf(context: ModelContext, shape: ModelAnnotationShape): VariantProperty[] {
  return getShapeProperties(shape).map((entry) => ({
    attributeRef: `${shape.modelId}:${entry.attribute.id}`,
    name: entry.attribute.name,
    options: getOptions(context, entry)?.map(String),
  }));
}
