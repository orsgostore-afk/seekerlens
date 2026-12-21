import Snackbar from 'react-native-snackbar'

export function showToast(message: string, long = false) {
  Snackbar.show({
    text: message,
    duration: long ? Snackbar.LENGTH_LONG : Snackbar.LENGTH_SHORT,
  })
}
